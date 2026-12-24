// Song Library - one file, no build step.
//
// Paste a Spotify, YouTube or YouTube Music link and get MP3 files with the tags filled in:
// title, artists, album artist, album, year, track number, genre, cover art and lyrics.
//
// Audio is never taken from YouTube. It comes from catalogues that allow free downloads
// (Archive.org netlabel / 78 rpm / Live Music Archive collections, Jamendo) or from a file the
// user attaches. See README.md.
//
// Sections, in order:
//   settings, network, matching, metadata, audio sources, zip, audio, page

/* =====================================================================================
   SETTINGS - the only part you may want to edit
   ===================================================================================== */

// Jamendo is a catalogue of Creative Commons music with a free API.
// Create an application at https://devportal.jamendo.com to get a client id and paste it below.
// Leave it empty to search Archive.org only.
const JAMENDO_CLIENT_ID = "";

// iTunes storefront used for album, year, track number, genre and cover art. "US" has the widest
// catalogue; change it if your songs are mostly from another storefront (e.g. "EG", "GB", "FR").
const ITUNES_COUNTRY = "US";

// Cover art is stored inside the MP3 at this size (square, pixels).
const COVER_SIZE = 600;


/* =====================================================================================
   NETWORK
   ===================================================================================== */

// Network helpers.
//
// Two ways out of the page:
//   * direct(url)  - the browser talks to the site itself. Used for the music APIs that allow
//                    cross-origin requests (iTunes, LRCLIB, MusicBrainz, Archive.org, Jamendo).
//   * viaProxy(url) - the request goes through /proxy, a Pages Function on our own domain. Used
//                    only for the sites that refuse cross-origin requests (Spotify, YouTube).

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const DEFAULT_TIMEOUT = 20000;

class NetworkError extends Error {}

function timeoutSignal(ms) {
    if (typeof AbortSignal !== "undefined" && AbortSignal.timeout) return AbortSignal.timeout(ms);
    const controller = new AbortController();
    setTimeout(() => controller.abort(), ms);
    return controller.signal;
}

function proxyUrl(url, headers = {}) {
    const target = new URL("/proxy", location.origin);
    target.searchParams.set("url", url);
    if (headers && Object.keys(headers).length) target.searchParams.set("headers", JSON.stringify(headers));
    return target.toString();
}

async function request(url, { viaProxy = false, headers = {}, method = "GET", timeout = DEFAULT_TIMEOUT, body } = {}) {
    const target = viaProxy ? proxyUrl(url, headers) : url;
    let response;
    try {
        response = await fetch(target, { method, headers: viaProxy ? undefined : headers, body, signal: timeoutSignal(timeout) });
    } catch (error) {
        throw new NetworkError(error?.name === "TimeoutError" || error?.name === "AbortError" ? "timed out" : (error?.message || "network error"));
    }
    if (!response.ok) throw new NetworkError(`HTTP ${response.status}`);
    return response;
}

/* ---------- text and json ---------- */

async function directText(url, options) {
    return (await request(url, options)).text();
}

async function directJson(url, options) {
    const response = await request(url, { ...options, headers: { accept: "application/json", ...(options?.headers || {}) } });
    return response.json();
}

async function proxyText(url, headers, timeout) {
    return (await request(url, { viaProxy: true, headers, timeout })).text();
}

// Tries the site directly first and falls back to the proxy. Most APIs allow direct requests,
// so this keeps the proxy for the sites that really need it.
async function smartJson(url, options = {}) {
    try {
        return await directJson(url, options);
    } catch (error) {
        if (error instanceof NetworkError) {
            try { return await directJson(url, { ...options, viaProxy: true }); } catch { /* report the first error */ }
        }
        throw error;
    }
}

async function smartText(url, options = {}) {
    try {
        return await directText(url, options);
    } catch (error) {
        if (error instanceof NetworkError) {
            try { return await proxyText(url, options?.headers, options?.timeout); } catch { /* report the first error */ }
        }
        throw error;
    }
}

/* ---------- retries ---------- */

// Runs `task` up to `attempts` times, waiting a little longer each time.
async function withRetry(task, attempts = 2, pauseMs = 700) {
    let lastError;
    for (let attempt = 0; attempt < attempts; attempt++) {
        try {
            return await task(attempt);
        } catch (error) {
            lastError = error;
            if (attempt < attempts - 1) await wait(pauseMs * (attempt + 1));
        }
    }
    throw lastError;
}

/* ---------- files ---------- */

// Downloads a file and reports progress. `onProgress(0..1)` is called with null when the
// server does not say how large the file is.
async function downloadBytes(url, { onProgress, viaProxy = false, headers = {}, timeout = 120000 } = {}) {
    const response = await request(url, { viaProxy, headers, timeout });
    const total = Number(response.headers.get("content-length")) || 0;

    if (!response.body || !response.body.getReader) {
        const buffer = new Uint8Array(await response.arrayBuffer());
        onProgress?.(1);
        return buffer;
    }

    const reader = response.body.getReader();
    const parts = [];
    let received = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value);
        received += value.length;
        onProgress?.(total ? Math.min(received / total, 1) : null);
    }
    const bytes = new Uint8Array(received);
    let offset = 0;
    for (const part of parts) { bytes.set(part, offset); offset += part.length; }
    onProgress?.(1);
    return bytes;
}


/* =====================================================================================
   MATCHING (port of spotDL's matching rules)
   ===================================================================================== */

// Matches a Spotify song to the best YouTube result.
// This is a JavaScript port of the matching code in spotDL (spotdl/utils/matching.py and
// spotdl/providers/audio/base.py, MIT licence): same checks, same weights, same thresholds.

const FORBIDDEN_WORDS = [
    "bassboosted", "remix", "remastered", "remaster", "reverb", "bassboost", "live", "acoustic",
    "8daudio", "concert", "acapella", "slowed", "instrumental", "cover", "karaoke"
];
const ARTIST_JOIN_WORDS = ["feat", "ft", "featuring", "with", "mit", "x", "and", "und", "vs"];

/* ---------- string helpers ---------- */

function slugify(text) {
    return String(text ?? "")
        .normalize("NFKD").replace(/\p{M}+/gu, "")
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, "-")
        .replace(/^-+|-+$/g, "");
}

// Same idea as rapidfuzz's fuzz.ratio: 100 * (1 - indel distance / total length). Works on strings or arrays.
function ratio(a, b) {
    if (a == null || b == null) return 0;
    const x = Array.isArray(a) ? a : [...a];
    const y = Array.isArray(b) ? b : [...b];
    const total = x.length + y.length;
    if (total === 0) return 100;
    let previous = new Array(y.length + 1).fill(0);
    for (let i = 1; i <= x.length; i++) {
        const current = new Array(y.length + 1).fill(0);
        for (let j = 1; j <= y.length; j++) {
            current[j] = x[i - 1] === y[j - 1] ? previous[j - 1] + 1 : Math.max(previous[j], current[j - 1]);
        }
        previous = current;
    }
    return (2 * previous[y.length] / total) * 100;
}

const containsWords = (slugWords, slugString) => !!slugWords && `-${slugString}-`.includes(`-${slugWords}-`);
const replaceFirst = (text, find, withText) => text.replace(find, () => withText);
const stableSortBy = (list, key, descending) =>
    list.map((value, index) => ({ value, index, k: key(value) }))
        .sort((p, q) => (descending ? q.k - p.k : p.k - q.k) || p.index - q.index)
        .map((entry) => entry.value);

function createSongTitle(name, artists) {
    return artists.length >= 1 ? `${artists.join(", ")} - ${name}` : name;
}

function basedSort(strings, basedOn) {
    const sortedStrings = [...strings].sort();
    const sortedBase = [...basedOn].sort();
    const position = new Map(sortedBase.map((value, index) => [value, index]));
    const ordered = stableSortBy(sortedStrings, (s) => (position.has(s) ? position.get(s) : -1), true);
    return [ordered, sortedBase.reverse()];
}

function fillString(strings, mainString, stringToCheck) {
    let result = mainString;
    let testString = result.replaceAll("-", "");
    const simpleTest = stringToCheck.replaceAll("-", "");
    for (const text of strings) {
        const slug = slugify(text).replaceAll("-", "");
        if (slug && simpleTest.includes(slug) && !testString.includes(slug)) {
            result += `-${slug}`;
            testString += slug;
        }
    }
    return result;
}

function createCleanString(words, text, sort = false, joinWith = "-") {
    const base = slugify(text).replaceAll("-", "");
    const final = [];
    for (const word of words) {
        const slug = slugify(word).replaceAll("-", "");
        if (base.includes(slug)) continue;
        final.push(slug);
    }
    if (sort) final.sort();
    return final.join(joinWith);
}

function createMatchStrings(song, result) {
    const slugSongName = slugify(song.name);
    const slugSongTitle = slugify(createSongTitle(song.name, song.artists));
    let test1 = slugify(result.name);
    let test2 = result.verified ? slugSongName : slugSongTitle;
    test1 = fillString(song.artists, test1, test2);
    test2 = fillString(song.artists, test2, test1);
    const [list1, list2] = basedSort(test1.split("-"), test2.split("-"));
    return [list1.join("-"), list2.join("-")];
}

/* ---------- artists ---------- */

function calcMainArtistMatch(song, result) {
    if (!result.artists?.length) return 0;
    const songArtists = song.artists.map(slugify);
    const resultArtists = result.artists.map(slugify);
    const [sortedSong, sortedResult] = basedSort(songArtists, resultArtists);
    const slugSongMain = slugify(song.artists[0]);
    const slugResultMain = sortedResult[0];

    if (song.artists.length > 1 && result.artists.length === 1) {
        let leftover = `-${slugResultMain}-`;
        for (const artist of [...sortedSong].sort((a, b) => b.length - a.length)) {
            if (artist) leftover = replaceFirst(leftover, `-${artist}-`, "-");
        }
        const leftoverWords = leftover.split("-").filter((w) => w && !ARTIST_JOIN_WORDS.includes(w));
        if (containsWords(slugSongMain, slugResultMain) && !leftoverWords.length) return 100;
        const spelling = ratio(slugSongMain.replaceAll("-", ""), slugResultMain.replaceAll("-", ""));
        return spelling >= 85 ? spelling : 0;
    }

    let match = ratio(slugSongMain, slugResultMain);
    if (match < 50 && songArtists.length > 1) {
        for (const a of songArtists.slice(0, 2)) {
            for (const b of sortedResult.slice(0, 2)) match = Math.max(match, ratio(a, b));
        }
    }
    return match;
}

function calcArtistsMatch(song, result) {
    if (song.artists.length === 1 || !result.artists?.length) return 0;

    if (result.artists.length === 1) {
        const slugResultArtist = slugify(result.artists[0]);
        const slugResultName = slugify(result.name);
        const slugSongName = slugify(song.name.split(/\s(?:[(\[]\s*(?:feat|ft|featuring|with)\b|(?:feat|ft|featuring)\b)/i)[0]);

        let slugTitleArtists;
        if (containsWords(slugSongName, slugResultName)) {
            slugTitleArtists = replaceFirst(`-${slugResultName}-`, `-${slugSongName}-`, "-");
        } else {
            const words = slugResultName.split("-");
            let joinIndex = words.findIndex((w) => ARTIST_JOIN_WORDS.includes(w));
            if (joinIndex === -1) joinIndex = words.length;
            slugTitleArtists = words.slice(joinIndex + 1).join("-");
        }

        const slugMain = slugify(song.artists[0]);
        const otherArtists = replaceFirst(`-${slugResultArtist}-`, `-${slugMain}-`, "-");
        const otherTitleArtists = replaceFirst(`-${slugTitleArtists}-`, `-${slugMain}-`, "-");

        let found = 0;
        for (const artist of song.artists.slice(1).map(slugify)) {
            if (containsWords(slugMain, artist)) {
                found += containsWords(artist, slugResultArtist) || containsWords(artist, slugTitleArtists) ? 1 : 0;
            } else {
                found += containsWords(artist, otherArtists) || containsWords(artist, otherTitleArtists) ? 1 : 0;
            }
        }
        return (found / (song.artists.length - 1)) * 100;
    }

    let [list1, list2] = basedSort(song.artists.map(slugify), result.artists.map(slugify));
    list1 = list1.slice(1);
    list2 = list2.slice(1);
    let total = 0;
    const length = Math.max(list1.length, list2.length);
    for (let i = 0; i < length; i++) total += ratio(list1[i], list2[i]);
    return total / list1.length;
}

function artistsMatchFixup1(song, result, score) {
    if (result.verified || score > 50) return score;
    const channelMatch = ratio(slugify(song.artists[0]), result.artists?.length ? slugify(result.artists.join(", ")) : "");
    score = Math.max(score, channelMatch);

    if (score <= 70) {
        const resultName = slugify(result.name).replaceAll("-", "");
        let hits = 0;
        for (const artist of song.artists) if (resultName.includes(slugify(artist).replaceAll("-", ""))) hits += 1;
        score = Math.max(score, (hits / song.artists.length) * 100);
    }
    if (score <= 70) {
        const words1 = song.artists.flatMap((artist) => slugify(artist).split("-"));
        const words2 = (result.artists || []).flatMap((artist) => slugify(artist).split("-"));
        score = Math.max(score, ratio(words1, words2));
    }
    return score;
}

function artistsMatchFixup2(song, result, score) {
    if (score > 70 || !result.verified) return score;
    const slugSongName = slugify(song.name);
    const slugResultName = slugify(result.name);
    const hasMainArtist = score / (song.artists.length > 1 ? 2 : 1) > 50;
    const [, matchString2] = createMatchStrings(song, result);

    for (const artist of song.artists.slice(hasMainArtist ? 1 : 0)) {
        if (matchString2.replaceAll("-", "").includes(slugify(artist).replaceAll("-", ""))) score += 5;
    }
    if (score <= 70) {
        const list1 = createCleanString(song.artists, slugSongName, true);
        const list2 = createCleanString(result.artists?.length ? result.artists : [result.author], slugResultName, true);
        score = Math.max(score, ratio(list1, list2));
    }
    return score;
}

function artistsMatchFixup3(song, result, score) {
    if (score > 70 || !result.artists?.length || result.artists.length > 1 || song.artists.length === 1) return score;
    const fixup = ratio(slugify(result.name), slugify(createSongTitle(song.name, [song.artists[0]])));
    if (fixup >= 80) score = (score + fixup) / 2;
    return Math.min(score, 100);
}

/* ---------- name, time, album ---------- */

function calcNameMatch(song, result) {
    const [matchString1, matchString2] = createMatchStrings(song, result);
    const [resultWords, songWords] = basedSort(slugify(result.name).split("-"), slugify(song.name).split("-"));
    let nameMatch = ratio(resultWords.join("-"), songWords.join("-"));
    if (nameMatch <= 75) nameMatch = Math.max(nameMatch, ratio(matchString1, matchString2));
    return nameMatch;
}

// When the length of the song or the result is unknown, the length cannot count for or against it.
function calcTimeMatch(song, result) {
    if (!song.duration || !result.duration) return 100;
    return Math.exp(-0.1 * Math.abs(song.duration - result.duration)) * 100;
}

function calcAlbumMatch(song, result) {
    if (!result.album || !song.album) return 0;
    return ratio(slugify(song.album), slugify(result.album));
}

function checkCommonWord(song, result) {
    const toCheck = slugify(result.name).replaceAll("-", "");
    return slugify(song.name).split("-").some((word) => word !== "" && toCheck.includes(word));
}

function forbiddenWordsIn(song, result) {
    const songName = slugify(song.name).replaceAll("-", "");
    const toCheck = slugify(result.name).replaceAll("-", "");
    return FORBIDDEN_WORDS.filter((word) => toCheck.includes(word) && !songName.includes(word));
}

/* ---------- scoring ---------- */

// song: { name, artists: [..], album, duration }
// result: { id, name, artists: [..] | null, author, duration, verified, album, views }
// Returns [{ result, score }] for the results that pass spotDL's checks.
function orderResults(results, song) {
    const scored = [];
    for (const result of results) {
        if (!checkCommonWord(song, result)) continue;

        let artistsMatch = calcMainArtistMatch(song, result) + calcArtistsMatch(song, result);
        artistsMatch /= song.artists.length > 1 ? 2 : 1;
        artistsMatch = artistsMatchFixup1(song, result, artistsMatch);
        artistsMatch = artistsMatchFixup2(song, result, artistsMatch);
        artistsMatch = artistsMatchFixup3(song, result, artistsMatch);

        let nameMatch = calcNameMatch(song, result);
        nameMatch -= 15 * forbiddenWordsIn(song, result).length;

        const albumMatch = calcAlbumMatch(song, result);
        const timeMatch = calcTimeMatch(song, result);

        if (nameMatch <= 60) continue;
        if (artistsMatch < 70) continue;

        let average = (artistsMatch + nameMatch) / 2;
        if (result.verified && result.album && albumMatch <= 80) average = (average + albumMatch) / 2;

        if (timeMatch < 25) continue;
        if (timeMatch < 50 && average < 75) continue;
        if (average <= 85 || timeMatch < 0) average = (average + timeMatch) / 2;

        scored.push({ result, score: Math.min(average, 100) });
    }
    return scored;
}

// Port of get_best_result: among the best matches (within 8 points), the most viewed one gets a bonus.
function pickBest(scored) {
    if (!scored.length) return null;
    const sorted = [...scored].sort((a, b) => b.score - a.score);
    const close = sorted.filter((entry) => sorted[0].score - entry.score <= 8);
    if (close.length === 1) return close[0];

    const views = close.map((entry) => Number(entry.result.views) || 0);
    const highest = Math.max(...views);
    const lowest = Math.min(...views);
    if (highest === 0 || highest === lowest) return close[0];

    return close
        .map((entry, index) => ({
            ...entry,
            score: Math.min(entry.score + ((views[index] - lowest) / (highest - lowest)) * 15, 100)
        }))
        .reduce((a, b) => (b.score > a.score ? b : a));
}


/* =====================================================================================
   READING A LINK AND BUILDING THE SONG INFORMATION
   ===================================================================================== */

// Reading a link and building the song information: title, artists, album, year, track number,
// genre, duration, cover art and lyrics.
//
// Sources, all public pages and public APIs (no Spotify account, no API key needed):
//   * Spotify embed pages  -> title, artists, duration, release year, 30 s preview
//   * YouTube oEmbed / playlist page -> title and channel for YouTube links
//   * iTunes Search API    -> album, year, track number, genre, 600 px cover art
//   * MusicBrainz + Cover Art Archive -> fallback for album and cover
//   * LRCLIB               -> lyrics, plain and synced


class UserError extends Error {}

const MAX_PLAYLIST_SONGS = 100;

const SPOTIFY_HOSTS = new Set(["open.spotify.com"]);
const YOUTUBE_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be"]);
const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

/* ---------- links ---------- */

function parseLink(raw) {
    let url;
    try { url = new URL(String(raw).trim()); } catch { throw new UserError("That does not look like a link."); }
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new UserError("That does not look like a link.");
    const host = url.hostname.toLowerCase();

    if (SPOTIFY_HOSTS.has(host)) {
        const match = url.pathname.match(/\/(track|album|playlist)\/([A-Za-z0-9]+)/);
        if (!match) throw new UserError("Only Spotify song, album and playlist links are supported.");
        return { kind: `spotify-${match[1]}`, id: match[2] };
    }

    if (YOUTUBE_HOSTS.has(host)) {
        let videoId = "";
        if (host === "youtu.be") videoId = url.pathname.split("/")[1] || "";
        else if (url.pathname === "/watch") videoId = url.searchParams.get("v") || "";
        else videoId = (url.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]{11})/) || [])[1] || "";
        if (/^[\w-]{11}$/.test(videoId)) return { kind: "youtube-video", id: videoId };

        const list = url.searchParams.get("list");
        if (list && /^[\w-]+$/.test(list)) return { kind: "youtube-playlist", id: list };
        throw new UserError("This does not look like a YouTube video or playlist link.");
    }

    throw new UserError("Please paste a Spotify, YouTube or YouTube Music link.");
}

/* ---------- song objects ---------- */

function newSong(fields) {
    const artists = (fields.artists || []).filter(Boolean);
    const song = {
        id: "",
        source: "",
        title: "",
        album: "",
        albumArtist: "",
        year: "",
        trackNumber: null,
        trackTotal: null,
        genre: "",
        duration: 0,
        coverUrl: "",
        previewUrl: "",
        explicit: false,
        lyrics: undefined,
        lyricsState: "idle",
        ...fields
    };
    song.artists = artists.length ? artists : ["Unknown artist"];
    song.artist = artists.length ? artists.join(", ") : "Unknown artist";
    return song;
}

// "Rick Astley - Never Gonna Give You Up (Official Video)" -> artist + title
// YouTube titles put the artist on either side of the dash, so the channel name decides which side
// it is: whichever part looks like the channel is the artist, and the other part is the title.
const NOISE = /\s*[(\[]\s*(?:official|oficial|lyrics?|letra|lyric video|video lyric|vídeo|audio|video|music video|visuali[sz]er|hd|hq|4k|remaster(?:ed)?|explicit|performance video)[^)\]]*[)\]]/gi;

// True when one name is basically the other: the same string, or all of its words appear in it.
function sameName(a, b) {
    const one = slugify(a);
    const other = slugify(b);
    if (!one || !other) return false;
    if (ratio(one, other) >= 80) return true;
    const otherWords = other.split("-").filter(Boolean);
    return one.split("-").filter(Boolean).every((word) => otherWords.includes(word));
}

function cleanVideoTitle(rawTitle, channel) {
    const channelName = String(channel || "")
        .replace(/\s*-\s*Topic$/i, "")
        .replace(/VEVO$/i, "")
        .replace(/\s*(Official|Music)$/i, "")
        .trim();
    const title = String(rawTitle || "Unknown title").replace(NOISE, "").replace(/\s+/g, " ").trim() || String(rawTitle);

    const parts = title.split(/\s+[-–—]\s+/).filter(Boolean);
    if (parts.length >= 2) {
        const last = parts[parts.length - 1];
        if (sameName(channelName, parts[0])) return { artist: parts[0], title: parts.slice(1).join(" - ") };
        if (sameName(channelName, last)) return { artist: last, title: parts.slice(0, -1).join(" - ") };
        return { artist: channelName || parts[0], title };
    }
    return { artist: channelName || "Unknown artist", title };
}

const cleanText = (text) => String(text || "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
const splitArtists = (text) => cleanText(text).split(/,\s+|\s+&\s+|\s+feat\.?\s+|\s+ft\.?\s+/i).map((name) => name.trim()).filter(Boolean);

/* ---------- Spotify (public embed pages) ---------- */

function nextData(html) {
    const match = String(html).match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
    if (!match) return null;
    try { return JSON.parse(match[1]); } catch { return null; }
}

async function spotifyEntity(type, id) {
    const html = await withRetry(
        () => proxyText(`https://open.spotify.com/embed/${type}/${id}`, { "user-agent": BROWSER_UA, "accept-language": "en" }),
        2, 800
    );
    const entity = nextData(html)?.props?.pageProps?.state?.data?.entity;
    if (!entity) throw new UserError("Spotify did not return this page. Check that the link is public and correct.");
    return entity;
}

const entityYear = (entity) => {
    const release = typeof entity.releaseDate === "string" ? entity.releaseDate : (entity.releaseDate?.isoString || "");
    return (String(release).match(/^\d{4}/) || [""])[0];
};

function spotifyTrack(entity, id) {
    const artists = Array.isArray(entity.artists) && entity.artists.length
        ? entity.artists.map((artist) => cleanText(artist.name)).filter(Boolean)
        : splitArtists(entity.subtitle);
    return newSong({
        source: "spotify",
        id,
        title: cleanText(entity.name || entity.title),
        artists,
        year: entityYear(entity),
        duration: Math.round((Number(entity.duration) || 0) / 1000),
        previewUrl: entity.audioPreview?.url || "",
        explicit: !!entity.isExplicit
    });
}

function spotifyTrackFromList(track, extra = {}) {
    const uri = String(track.uri || "");
    return newSong({
        source: "spotify",
        id: uri.split(":")[2] || "",
        title: cleanText(track.title),
        artists: splitArtists(track.subtitle),
        duration: Math.round((Number(track.duration) || 0) / 1000),
        previewUrl: track.audioPreview?.url || "",
        explicit: !!track.isExplicit,
        ...extra
    });
}

async function loadSpotifyTrack(id) {
    return spotifyTrack(await spotifyEntity("track", id), id);
}

async function loadSpotifyCollection(kind, id) {
    const entity = await spotifyEntity(kind, id);
    const cover = entity.coverArt?.sources?.find((source) => source.url)?.url || "";
    const collectionAlbum = kind === "album" ? cleanText(entity.name) : "";
    const songs = (entity.trackList || [])
        .filter((track) => /^spotify:track:/.test(track.uri || "") && track.title)
        .slice(0, MAX_PLAYLIST_SONGS)
        .map((track, index) => spotifyTrackFromList(track, {
            album: collectionAlbum,
            albumArtist: kind === "album" ? splitArtists(entity.subtitle).join(", ") : "",
            year: kind === "album" ? entityYear(entity) : "",
            trackNumber: kind === "album" ? index + 1 : null,
            trackTotal: kind === "album" ? (entity.trackList || []).length : null,
            coverUrl: cover
        }));
    if (!songs.length) throw new UserError("No songs were found in this link.");
    return { isPlaylist: true, title: cleanText(entity.name || entity.title) || "Your songs", songs };
}

/* ---------- YouTube (oEmbed and the public playlist page) ---------- */

async function youtubeOembed(videoId) {
    const watch = encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`);
    const data = await smartJson(`https://www.youtube.com/oembed?url=${watch}&format=json`);
    if (!data?.title) throw new UserError("This video is unavailable.");
    return data;
}

async function loadYouTubeVideo(videoId) {
    const data = await youtubeOembed(videoId);
    const { title, artist } = cleanVideoTitle(data.title, data.author_name);
    return newSong({
        source: "youtube",
        id: videoId,
        title,
        artists: splitArtists(artist),
        coverUrl: data.thumbnail_url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`
    });
}

// Pulls the playlist data out of the page. YouTube puts it in `var ytInitialData = {...};`,
// and each row is a lockupViewModel with the video id, its title and the channel name.
function readInitialData(html) {
    const start = html.indexOf("ytInitialData");
    if (start === -1) return null;
    const open = html.indexOf("{", start);
    if (open === -1) return null;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = open; i < html.length; i++) {
        const char = html[i];
        if (inString) {
            if (escaped) escaped = false;
            else if (char === "\\") escaped = true;
            else if (char === '"') inString = false;
            continue;
        }
        if (char === '"') inString = true;
        else if (char === "{") depth++;
        else if (char === "}") {
            depth--;
            if (depth === 0) {
                try { return JSON.parse(html.slice(open, i + 1)); } catch { return null; }
            }
        }
    }
    return null;
}

function collectLockups(node, found = []) {
    if (!node || typeof node !== "object") return found;
    if (Array.isArray(node)) {
        for (const item of node) collectLockups(item, found);
        return found;
    }
    if (node.lockupViewModel) found.push(node.lockupViewModel);
    for (const value of Object.values(node)) collectLockups(value, found);
    return found;
}

async function loadYouTubePlaylist(listId) {
    const html = await withRetry(
        () => proxyText(`https://www.youtube.com/playlist?list=${encodeURIComponent(listId)}`, {
            "user-agent": BROWSER_UA, "accept-language": "en"
        }),
        2, 800
    );
    const data = readInitialData(html);
    if (!data) throw new UserError("Could not read this playlist page.");

    const songs = [];
    for (const lockup of collectLockups(data)) {
        const videoId = String(lockup.contentId || "");
        const rawTitle = lockup.metadata?.lockupMetadataViewModel?.title?.content || "";
        const rows = lockup.metadata?.lockupMetadataViewModel?.metadata?.contentMetadataViewModel?.metadataRows || [];
        const channel = rows[0]?.metadataParts?.[0]?.text?.content || "";
        if (!/^[\w-]{11}$/.test(videoId) || !rawTitle) continue;
        const { title, artist } = cleanVideoTitle(rawTitle, channel);
        songs.push(newSong({
            source: "youtube",
            id: videoId,
            title,
            artists: splitArtists(artist),
            coverUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`
        }));
        if (songs.length >= MAX_PLAYLIST_SONGS) break;
    }
    if (!songs.length) throw new UserError("No songs were found in this playlist.");

    const pageTitle = data.metadata?.playlistMetadataRenderer?.title || data.header?.pageHeaderRenderer?.pageTitle || "";
    return { isPlaylist: true, title: cleanText(pageTitle) || "Your playlist", songs };
}

/* ---------- album, year, cover and genre (iTunes) ---------- */

const artworkAt = (url, size) => String(url || "").replace(/\/\d+x\d+bb\.(jpg|png)$/i, `/${size}x${size}bb.jpg`);

function scoreItunes(song, result) {
    const nameScore = ratio(slugify(song.title), slugify(result.trackName));
    const artistScore = Math.max(...song.artists.map((artist) => ratio(slugify(artist), slugify(result.artistName))));
    const songDuration = Number(song.duration) || 0;
    const resultDuration = (Number(result.trackTimeMillis) || 0) / 1000;
    const timeScore = songDuration && resultDuration ? Math.exp(-0.1 * Math.abs(songDuration - resultDuration)) * 100 : 100;
    return { nameScore, artistScore, timeScore, total: nameScore * 0.45 + artistScore * 0.35 + timeScore * 0.2 };
}

// iTunes allows about twenty requests a minute from one address, so requests are spaced out and
// a busy period is retried instead of losing the album and the cover.
let itunesGate = Promise.resolve();
const ITUNES_GAP = 700;
const itunesCache = new Map();

function throughItunesGate(task) {
    const run = itunesGate.then(task, task);
    itunesGate = run.then(() => wait(ITUNES_GAP), () => wait(ITUNES_GAP));
    return run;
}

async function itunesLookup(song) {
    const term = `${song.artists[0]} ${song.title}`.replace(/\s+/g, " ").trim();
    const key = term.toLowerCase();
    if (itunesCache.has(key)) return itunesCache.get(key);

    const url = `https://itunes.apple.com/search?${new URLSearchParams({
        term, entity: "song", limit: "12", country: ITUNES_COUNTRY
    })}`;
    let data;
    try {
        data = await withRetry(() => throughItunesGate(() => smartJson(url, { timeout: 15000 })), 3, 2500);
    } catch {
        return null;
    }
    const results = (data?.results || []).filter((result) => result.kind === "song" && result.trackName);
    if (!results.length) { itunesCache.set(key, null); return null; }

    const scored = results
        .map((result) => ({ result, ...scoreItunes(song, result) }))
        .filter((entry) => entry.nameScore >= 70 && entry.artistScore >= 60)
        .sort((a, b) => b.total - a.total);
    const best = scored[0]?.result || null;
    itunesCache.set(key, best);
    return best;
}

// MusicBrainz + Cover Art Archive: only used when iTunes has nothing for a song.
async function musicBrainzLookup(song) {
    const query = `recording:"${song.title}" AND artist:"${song.artists[0]}"`;
    const url = `https://musicbrainz.org/ws/2/recording?${new URLSearchParams({ query, fmt: "json", limit: "5" })}`;
    const data = await smartJson(url, { timeout: 15000, headers: { "user-agent": "SongDownloader/3.0 ( https://github.com/filo66/song-downloader )" } });
    const recordings = data?.recordings || [];
    const best = recordings
        .map((recording) => ({ recording, score: Number(recording.score) || 0 }))
        .sort((a, b) => b.score - a.score)[0];
    if (!best || best.score < 80) return null;

    const release = (best.recording.releases || [])[0];
    return {
        album: release?.title || "",
        year: (release?.date || "").slice(0, 4),
        trackNumber: release?.media?.[0]?.position || null,
        trackTotal: release?.media?.[0]?.["track-count"] || null,
        coverUrl: release?.id ? `https://coverartarchive.org/release/${release.id}/front-${COVER_SIZE}` : ""
    };
}

// Fills in whatever is still missing. Called once per song, so the list can show rows fast.
async function enrichSong(song) {
    if (song.enriched) return song;
    song.enriched = true;

    if (!song.album || !song.coverUrl || !song.year || !song.genre) {
        try {
            const result = await itunesLookup(song);
            if (result) {
                song.album = song.album || cleanText(result.collectionName);
                song.albumArtist = song.albumArtist || cleanText(result.artistName);
                song.artist = song.artist && song.artist !== "Unknown artist" ? song.artist : cleanText(result.artistName);
                song.year = song.year || String(result.releaseDate || "").slice(0, 4);
                song.trackNumber = song.trackNumber || result.trackNumber || null;
                song.trackTotal = song.trackTotal || result.trackCount || null;
                song.genre = song.genre || cleanText(result.primaryGenreName);
                song.coverUrl = song.coverUrl || artworkAt(result.artworkUrl100, COVER_SIZE);
                if (!song.duration) song.duration = Math.round((Number(result.trackTimeMillis) || 0) / 1000);
            }
        } catch { /* the row still works without these */ }
    }

    if (!song.album || !song.coverUrl) {
        try {
            const extra = await musicBrainzLookup(song);
            if (extra) {
                song.album = song.album || extra.album;
                song.year = song.year || extra.year;
                song.trackNumber = song.trackNumber || extra.trackNumber;
                song.trackTotal = song.trackTotal || extra.trackTotal;
                song.coverUrl = song.coverUrl || extra.coverUrl;
            }
        } catch { /* optional */ }
    }

    if (!song.coverUrl) song.coverUrl = "";
    return song;
}

/* ---------- lyrics (LRCLIB) ---------- */

const normalise = (text) => slugify(String(text || "").replace(/\s*[([].*?[)\]]\s*/g, " "));

function lyricsScore(song, entry) {
    const title = ratio(normalise(song.title), normalise(entry.trackName));
    const artist = Math.max(...song.artists.map((name) => ratio(normalise(name), normalise(entry.artistName))));
    const entryDuration = Number(entry.duration) || 0;
    const time = song.duration && entryDuration ? Math.abs(entryDuration - song.duration) : 99;
    let score = title * 0.5 + artist * 0.3;
    score += time <= 2 ? 20 : time <= 5 ? 10 : time <= 12 ? 0 : -15;
    return score;
}

// Returns { plain, synced } or null.
async function fetchLyrics(song) {
    const attempts = [
        { track_name: song.title, artist_name: song.artists[0] },
        { track_name: song.title },
        { q: `${song.artists[0]} ${song.title}` }
    ];
    for (const params of attempts) {
        let list;
        try {
            list = await smartJson(`https://lrclib.net/api/search?${new URLSearchParams(params)}`, {
                timeout: 15000, headers: { "user-agent": "SongDownloader/3.0" }
            });
        } catch { continue; }
        if (!Array.isArray(list) || !list.length) continue;

        const best = list
            .filter((entry) => entry.plainLyrics || entry.syncedLyrics)
            .map((entry) => ({ entry, score: lyricsScore(song, entry) }))
            .sort((a, b) => b.score - a.score)[0];
        if (!best || best.score < 55) continue;

        const plain = best.entry.plainLyrics || String(best.entry.syncedLyrics || "").replace(/\[[^\]]*\]\s*/g, "");
        const synced = best.entry.syncedLyrics || "";
        if (plain.trim() || synced.trim()) return { plain: plain.trim(), synced: synced.trim() };
    }
    return null;
}

/* ---------- public API ---------- */

async function loadLink(rawUrl) {
    const link = parseLink(rawUrl);
    switch (link.kind) {
        case "youtube-video":
            return { isPlaylist: false, title: "", songs: [await loadYouTubeVideo(link.id)] };
        case "youtube-playlist":
            return await loadYouTubePlaylist(link.id);
        case "spotify-track":
            return { isPlaylist: false, title: "", songs: [await loadSpotifyTrack(link.id)] };
        case "spotify-album":
        case "spotify-playlist":
            return await loadSpotifyCollection(link.kind.split("-")[1], link.id);
        default:
            throw new UserError("Please paste a Spotify, YouTube or YouTube Music link.");
    }
}

// Small helper used by the UI to keep the search polite when a playlist has many songs.
const politePause = () => wait(120);


/* =====================================================================================
   LICENSED AUDIO SOURCES
   ===================================================================================== */

// Finding the actual audio file.
//
// The app never takes audio from YouTube or from anywhere that does not allow it. It searches
// catalogues that license free distribution:
//
//   * Archive.org, limited to three collections that are free to download:
//       netlabels  - Creative Commons netlabel releases
//       78rpm      - public domain 78 rpm records
//       etree      - Live Music Archive, where the artists allow recording and sharing
//     (Archive.org also hosts plenty of user-uploaded copies of commercial music. Those items
//     are not in these collections, so they are never offered.)
//   * Jamendo, a Creative Commons catalogue with a free API. Set JAMENDO_CLIENT_ID in js/config.js.
//
// When nothing is found, the song stays in the list and the user can attach an audio file they
// already have; the tagging step then runs on that file.


const SOURCES = {
    archive: { label: "Archive.org", note: "free collection" },
    jamendo: { label: "Jamendo", note: "Creative Commons" },
    local: { label: "Your file", note: "" }
};

const ARCHIVE_COLLECTIONS = "(netlabels OR 78rpm OR etree)";
const ARCHIVE_SEARCH = "https://archive.org/advancedsearch.php";
const MIN_SCORE = 76;

/* ---------- helpers ---------- */

const quote = (text) => String(text || "").replace(/["\\]/g, " ").replace(/\s+/g, " ").trim();

const wantedFor = (song) => ({
    name: song.title,
    artists: song.artists?.length ? song.artists : [song.artist || "Unknown artist"],
    album: song.album,
    duration: Number(song.duration) || 0
});

/* ---------- Archive.org ---------- */

async function archiveSearch(query, rows = 8) {
    const url = `${ARCHIVE_SEARCH}?${new URLSearchParams({
        q: query,
        rows: String(rows),
        page: "1",
        output: "json"
    })}&fl[]=identifier&fl[]=title&fl[]=creator&fl[]=year`;
    const data = await smartJson(url, { timeout: 15000 });
    return data?.response?.docs || [];
}

async function archiveItem(identifier) {
    const data = await smartJson(`https://archive.org/metadata/${encodeURIComponent(identifier)}`, { timeout: 15000 });
    return { metadata: data?.metadata || {}, files: data?.files || [] };
}

const isAudioFile = (file) => /\.(mp3|m4a|ogg|oga|flac|wav)$/i.test(file.name || "");
const isMp3 = (file) => /\.mp3$/i.test(file.name || "");

// Item metadata is not consistent: some items carry title/artist/album on each file, others only
// on the item. Both are used.
function archiveCandidates(identifier, item) {
    const meta = item.metadata;
    const itemCreator = Array.isArray(meta.creator) ? meta.creator[0] : meta.creator;
    const itemTitle = Array.isArray(meta.title) ? meta.title[0] : meta.title;
    const licence = meta.licenseurl || meta.license || "";

    const files = item.files.filter(isAudioFile);
    // Prefer MP3: it needs no conversion and is much smaller than FLAC.
    const mp3Files = files.filter(isMp3);
    const chosen = mp3Files.length ? mp3Files : files;

    return chosen.map((file) => {
        const track = String(file.track || "");
        const [number, total] = track.split("/");
        return {
            id: `${identifier}/${file.name}`,
            name: String(file.title || itemTitle || file.name || "").replace(/^\d+\s*[-_.]\s*/, "").trim(),
            artists: [String(file.artist || itemCreator || "").trim()].filter(Boolean),
            author: String(itemCreator || ""),
            album: String(file.album || meta.album || ""),
            duration: Math.round(Number(file.length) || 0),
            verified: false,
            views: null,
            albumTrack: Number(number) || null,
            albumTotal: Number(total) || null,
            year: String(meta.year || meta.date || "").slice(0, 4),
            genre: String(meta.genre || ""),
            url: `https://archive.org/download/${encodeURIComponent(identifier)}/${encodeURIComponent(file.name)}`,
            source: "archive",
            licence,
            mime: isMp3(file) ? "audio/mpeg" : (String(file.format || "").includes("FLAC") ? "audio/flac" : "audio/ogg")
        };
    });
}

async function searchArchive(song) {
    const wanted = wantedFor(song);
    const title = quote(song.title);
    const artist = quote(song.artists[0]);
    const base = `mediatype:(audio) AND collection:${ARCHIVE_COLLECTIONS}`;
    const queries = [
        `title:("${title}") AND creator:("${artist}") AND ${base}`,
        `title:("${title}") AND ${base}`,
        `("${title}" "${artist}") AND ${base}`
    ];

    const seen = new Set();
    const candidates = [];
    for (const query of queries) {
        let docs = [];
        try { docs = await archiveSearch(query); } catch { continue; }
        const fresh = docs.filter((doc) => doc.identifier && !seen.has(doc.identifier)).slice(0, 4);
        for (const doc of fresh) {
            seen.add(doc.identifier);
            try {
                const item = await archiveItem(doc.identifier);
                candidates.push(...archiveCandidates(doc.identifier, item));
            } catch { /* skip this item */ }
            await wait(150);
        }
        if (candidates.length >= 60) break;
    }
    if (!candidates.length) return null;

    const scored = orderResults(candidates, wanted);
    const best = pickBest(scored);
    if (!best || best.score < MIN_SCORE) return null;
    return { ...best.result, score: best.score };
}

/* ---------- Jamendo ---------- */

async function searchJamendo(song) {
    if (!JAMENDO_CLIENT_ID) return null;
    const url = `https://api.jamendo.com/v3.0/tracks/?${new URLSearchParams({
        client_id: JAMENDO_CLIENT_ID,
        format: "json",
        limit: "12",
        search: `${song.title} ${song.artists[0]}`,
        audioformat: "mp32",
        include: "musicinfo"
    })}`;
    const data = await smartJson(url, { timeout: 15000 });
    const tracks = (data?.results || []).filter((track) => track.audio);
    if (!tracks.length) return null;

    const candidates = tracks.map((track) => ({
        id: `jamendo/${track.id}`,
        name: String(track.name || ""),
        artists: [String(track.artist_name || "").trim()].filter(Boolean),
        author: track.artist_name || "",
        album: track.album_name || "",
        duration: Math.round(Number(track.duration) || 0),
        verified: false,
        views: null,
        year: "",
        genre: track.musicinfo?.tags?.genres?.[0] || "",
        url: track.audio,
        coverUrl: track.album_image || track.image || "",
        source: "jamendo",
        licence: track.license_ccurl || "",
        mime: "audio/mpeg"
    }));

    const best = pickBest(orderResults(candidates, wantedFor(song)));
    if (!best || best.score < MIN_SCORE) return null;
    return { ...best.result, score: best.score };
}

/* ---------- public API ---------- */

// Returns the best licensed audio match for a song, or null.
async function findAudio(song) {
    const order = JAMENDO_CLIENT_ID ? [searchJamendo, searchArchive] : [searchArchive, searchJamendo];
    for (const search of order) {
        try {
            const found = await search(song);
            if (found) return found;
        } catch { /* try the next catalogue */ }
    }
    return null;
}

// Downloads the audio for a match, reporting progress.
async function downloadAudio(match, onProgress) {
    const viaProxy = match.source === "jamendo";
    return withRetry(() => downloadBytes(match.url, {
        onProgress,
        viaProxy,
        timeout: 180000
    }), 2, 1200);
}


/* =====================================================================================
   ZIP WRITER
   ===================================================================================== */

// A small ZIP writer, so a whole library can be saved as one download with folders inside.
// Files are stored without compression: MP3s and JPEGs are already compressed, so this is fast
// and keeps the code small. Works on Uint8Array, ArrayBuffer and strings.

const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        table[n] = c >>> 0;
    }
    return table;
})();

function crc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(date = new Date()) {
    const time = ((date.getHours() & 0x1f) << 11) | ((date.getMinutes() & 0x3f) << 5) | ((date.getSeconds() / 2) & 0x1f);
    const day = (((date.getFullYear() - 1980) & 0x7f) << 9) | (((date.getMonth() + 1) & 0x0f) << 5) | (date.getDate() & 0x1f);
    return { time, day };
}

const toBytes = (data) => {
    if (typeof data === "string") return new TextEncoder().encode(data);
    if (data instanceof Uint8Array) return data;
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    throw new Error("Unsupported file data");
};

// files: [{ path: "Artist/Album/01 - Song.mp3", data }]
function makeZip(files, date = new Date()) {
    const { time, day } = dosDateTime(date);
    const encoder = new TextEncoder();
    const entries = [];
    let offset = 0;

    for (const file of files) {
        const nameBytes = encoder.encode(file.path.replace(/^\/+/, ""));
        const data = toBytes(file.data);
        const crc = crc32(data);

        const local = new Uint8Array(30 + nameBytes.length);
        const localView = new DataView(local.buffer);
        localView.setUint32(0, 0x04034b50, true); // local file header
        localView.setUint16(4, 20, true);         // version needed
        localView.setUint16(6, 0x0800, true);     // UTF-8 names
        localView.setUint16(8, 0, true);          // stored
        localView.setUint16(10, time, true);
        localView.setUint16(12, day, true);
        localView.setUint32(14, crc, true);
        localView.setUint32(18, data.length, true);
        localView.setUint32(22, data.length, true);
        localView.setUint16(26, nameBytes.length, true);
        localView.setUint16(28, 0, true);
        local.set(nameBytes, 30);

        entries.push({ nameBytes, crc, size: data.length, offset, local, data });
        offset += local.length + data.length;
    }

    const centralSize = entries.reduce((sum, entry) => sum + 46 + entry.nameBytes.length, 0);
    const output = new Uint8Array(offset + centralSize + 22);
    let position = 0;

    for (const entry of entries) {
        output.set(entry.local, position);
        position += entry.local.length;
        output.set(entry.data, position);
        position += entry.data.length;
    }

    for (const entry of entries) {
        const header = new Uint8Array(46 + entry.nameBytes.length);
        const view = new DataView(header.buffer);
        view.setUint32(0, 0x02014b50, true); // central directory header
        view.setUint16(4, 20, true);         // version made by
        view.setUint16(6, 20, true);         // version needed
        view.setUint16(8, 0x0800, true);     // UTF-8 names
        view.setUint16(10, 0, true);         // stored
        view.setUint16(12, time, true);
        view.setUint16(14, day, true);
        view.setUint32(16, entry.crc, true);
        view.setUint32(20, entry.size, true);
        view.setUint32(24, entry.size, true);
        view.setUint16(28, entry.nameBytes.length, true);
        view.setUint16(30, 0, true);         // extra length
        view.setUint16(32, 0, true);         // comment length
        view.setUint16(34, 0, true);         // disk number
        view.setUint16(36, 0, true);         // internal attributes
        view.setUint32(38, 0, true);         // external attributes
        view.setUint32(42, entry.offset, true);
        header.set(entry.nameBytes, 46);
        output.set(header, position);
        position += header.length;
    }

    const end = new Uint8Array(22);
    const endView = new DataView(end.buffer);
    endView.setUint32(0, 0x06054b50, true); // end of central directory
    endView.setUint16(8, entries.length, true);
    endView.setUint16(10, entries.length, true);
    endView.setUint32(12, centralSize, true);
    endView.setUint32(16, offset, true);
    output.set(end, position);

    return new Blob([output], { type: "application/zip" });
}


/* =====================================================================================
   CONVERTING AND TAGGING
   ===================================================================================== */

// Turning a song into a finished MP3: get the audio, convert it if it is not MP3, cut the cover
// to a square, and write the ID3 tags (title, artists, album, album artist, year, track number,
// genre, cover art and lyrics).
//
// Everything runs in the visitor's browser. The audio comes from a licensed catalogue
// (see audio-sources.js) or from a file the user attaches.


const CDN = "https://cdn.jsdelivr.net/npm";
const CDN_BACKUP = "https://unpkg.com";

// The small ffmpeg.wasm wrapper and its worker live in this repo (vendor/ffmpeg): a browser
// refuses to start a worker from another domain. Only the big core files come from the CDN.
// The wrapper loads its worker (vendor/ffmpeg/814.ffmpeg.js) from the folder it sits in, so the two
// files must stay together and keep their names.
const FFMPEG_WRAPPER = "/vendor/ffmpeg/Ffmpeg.js";
const CORE_VERSION = "@ffmpeg/core@0.12.9/dist/umd";
const ID3_URL = `${CDN}/browser-id3-writer@6.4.0/dist/browser-id3-writer.mjs`;

/* ---------- helpers ---------- */

function looksLikeMp3(bytes, name = "", mime = "") {
    if (/audio\/mpeg|audio\/mp3/i.test(mime) || /\.mp3$/i.test(name)) return true;
    if (!bytes || bytes.length < 3) return false;
    // "ID3" tag, or an MPEG frame header (11 set bits).
    return (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0);
}

function loadScript(src) {
    return new Promise((resolve, reject) => {
        const existing = document.querySelector(`script[src="${src}"]`);
        if (existing) {
            if (window.FFmpegWASM) resolve();
            else existing.addEventListener("load", resolve, { once: true });
            return;
        }
        const script = document.createElement("script");
        script.src = src;
        script.onload = resolve;
        script.onerror = () => reject(new Error("Could not load " + src));
        document.head.append(script);
    });
}

async function toBlobUrl(path, type) {
    let lastError = null;
    for (const base of [CDN, CDN_BACKUP]) {
        try {
            const response = await fetch(`${base}/${path}`);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            return URL.createObjectURL(new Blob([await response.blob()], { type }));
        } catch (error) {
            lastError = error;
        }
    }
    throw new Error(`Could not download the audio converter (${lastError?.message || "network error"}).`);
}

/* ---------- ffmpeg.wasm ---------- */

let ffmpegPromise = null;

function getFFmpeg() {
    if (!ffmpegPromise) {
        ffmpegPromise = (async () => {
            await loadScript(FFMPEG_WRAPPER);
            if (!window.FFmpegWASM?.FFmpeg) throw new Error("The audio converter did not load. Refresh the page and try again.");
            const ffmpeg = new window.FFmpegWASM.FFmpeg();
            await ffmpeg.load({
                coreURL: await toBlobUrl(`${CORE_VERSION}/ffmpeg-core.js`, "text/javascript"),
                wasmURL: await toBlobUrl(`${CORE_VERSION}/ffmpeg-core.wasm`, "application/wasm")
            });
            return ffmpeg;
        })().catch((error) => { ffmpegPromise = null; throw error; });
    }
    return ffmpegPromise;
}

// The converter handles one song at a time.
let conversionQueue = Promise.resolve();

function convertToMp3(bytes, bitrate, onStatus) {
    const job = conversionQueue.then(async () => {
        onStatus?.("Loading the audio converter (first time only, about 30 MB)", null);
        const ffmpeg = await getFFmpeg();

        const onProgress = ({ progress }) => onStatus?.("Converting to MP3", Math.max(0, Math.min(progress, 1)));
        ffmpeg.on("progress", onProgress);
        try {
            onStatus?.("Converting to MP3", 0);
            await ffmpeg.writeFile("input.audio", bytes);
            const code = await ffmpeg.exec([
                "-i", "input.audio", "-vn", "-map_metadata", "-1",
                "-c:a", "libmp3lame", "-b:a", `${bitrate}k`, "output.mp3"
            ]);
            if (code !== 0) throw new Error("The converter failed on this file.");
            return await ffmpeg.readFile("output.mp3");
        } finally {
            ffmpeg.off("progress", onProgress);
            for (const name of ["input.audio", "output.mp3"]) {
                try { await ffmpeg.deleteFile(name); } catch { /* file may not exist */ }
            }
        }
    });
    conversionQueue = job.catch(() => {});
    return job;
}

/* ---------- cover art ---------- */

// Fetches the cover, crops it to a centred square and returns JPEG bytes, or null.
async function fetchCoverJpeg(url, size = COVER_SIZE) {
    if (!url) return null;
    let blob = null;
    try {
        const response = await fetch(url, { mode: "cors" });
        if (response.ok) blob = await response.blob();
    } catch { /* try the proxy below */ }
    if (!blob) {
        try {
            const response = await fetch(`/proxy?${new URLSearchParams({ url })}`);
            if (response.ok) blob = await response.blob();
        } catch { return null; }
    }
    if (!blob) return null;

    try {
        const bitmap = await createImageBitmap(blob);
        const side = Math.min(bitmap.width, bitmap.height);
        const pixels = Math.min(side, size);
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = pixels;
        canvas.getContext("2d").drawImage(
            bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, pixels, pixels
        );
        const jpeg = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
        return jpeg ? await jpeg.arrayBuffer() : null;
    } catch {
        return null;
    }
}

/* ---------- tags ---------- */

// A frame the writer may not support should never stop the download.
function optionalFrame(writer, name, value) {
    try { writer.setFrame(name, value); } catch { /* skipped */ }
}

async function tagMp3(mp3Bytes, song, { cover = null, lyrics = null, metadata = true } = {}) {
    const { ID3Writer } = await import(ID3_URL);
    const buffer = mp3Bytes.buffer.slice(mp3Bytes.byteOffset, mp3Bytes.byteOffset + mp3Bytes.byteLength);
    const writer = new ID3Writer(buffer);

    if (metadata) {
        writer.setFrame("TIT2", song.title || "Unknown title");
        writer.setFrame("TPE1", song.artists?.length ? song.artists : [song.artist || "Unknown artist"]);
        writer.setFrame("TPE2", [song.albumArtist || song.artists?.[0] || song.artist || "Unknown artist"]);
        writer.setFrame("TALB", song.album || song.title || "Unknown album");
        // The writer implements ID3v2.3, which stores the year as a plain number.
        if (/^\d{4}$/.test(String(song.year || ""))) writer.setFrame("TYER", Number(song.year));
        if (song.trackNumber) {
            writer.setFrame("TRCK", song.trackTotal ? `${song.trackNumber}/${song.trackTotal}` : String(song.trackNumber));
        }
        if (song.genre) optionalFrame(writer, "TCON", [song.genre]);
        if (cover) writer.setFrame("APIC", { type: 3, data: cover, description: "Cover" });
        if (song.source) optionalFrame(writer, "TXXX", { description: "source", value: `${song.source}:${song.id || ""}` });
    }
    if (lyrics) writer.setFrame("USLT", { description: "", lyrics, language: "eng" });

    writer.addTag();
    return writer.getBlob();
}

/* ---------- file names ---------- */

const safePart = (text, fallback) => {
    const name = String(text || "").replace(/[<>:"/\\|?*\x00-\x1f]/g, "").replace(/\s+/g, " ").trim().replace(/^\.+|\.+$/g, "");
    return name.slice(0, 120) || fallback;
};

function fileBaseName(song) {
    const artist = safePart(song.artists?.[0] || song.artist, "Unknown artist");
    const title = safePart(song.title, "song");
    return `${artist} - ${title}`;
}

function libraryPath(song, index) {
    const artist = safePart(song.albumArtist || song.artists?.[0] || song.artist, "Unknown artist");
    const album = safePart(song.album, "Singles");
    const number = song.trackNumber || index + 1;
    const track = `${String(number).padStart(2, "0")} - ${safePart(song.title, "song")}.mp3`;
    return `${artist}/${album}/${track}`;
}

/* ---------- the whole job ---------- */

// Builds the finished MP3.
//   song   - from the results list
//   match  - licensed audio match from audio-sources.js (null when the user attaches a file)
//   file   - a File the user attached (null when the audio comes from a match)
// onStage(message, fraction) reports progress for the whole job.
async function buildTrack({ song, match = null, file = null, options, onStage = () => {} }) {
    let bytes;
    let name = "";
    let mime = "";

    if (file) {
        onStage("Reading your file", 0);
        bytes = new Uint8Array(await file.arrayBuffer());
        name = file.name;
        mime = file.type;
        onStage("Reading your file", 1);
    } else if (match) {
        onStage(`Downloading from ${match.source === "jamendo" ? "Jamendo" : "Archive.org"}`, 0);
        bytes = await downloadAudio(match, (fraction) => onStage("Downloading audio", fraction == null ? null : fraction * 0.55));
        name = match.url;
        mime = match.mime || "";
    } else {
        throw new Error("No audio source for this song.");
    }

    let mp3 = bytes;
    if (!looksLikeMp3(bytes, name, mime)) {
        mp3 = await convertToMp3(bytes, options.quality, (message, fraction) =>
            onStage(message, fraction == null ? null : 0.55 + fraction * 0.35));
    } else {
        onStage("Audio ready", 0.9);
    }

    onStage("Adding cover and tags", 0.93);
    const cover = options.metadata ? await fetchCoverJpeg(song.coverUrl) : null;

    let lyrics = null;
    if (options.lyrics) {
        if (song.lyrics && song.lyrics.plain) lyrics = song.lyrics.plain;
        else if (song.lyricsText) lyrics = song.lyricsText;
    }

    const blob = await tagMp3(mp3, song, { cover, lyrics, metadata: options.metadata });
    onStage("Done", 1);
    return {
        blob,
        filename: `${fileBaseName(song)}.mp3`,
        sidecars: {
            cover,
            lyrics: song.lyrics?.synced || song.lyrics?.plain || "",
            synced: !!song.lyrics?.synced
        }
    };
}


/* =====================================================================================
   THE PAGE
   ===================================================================================== */

// The page: read the link, list the songs, find licensed audio, and build the MP3s.


window.__appReady = true;

const $ = (id) => document.getElementById(id);
$("status").textContent = "";
const PLACEHOLDER = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 48 48'%3E%3Ctext x='24' y='33' text-anchor='middle' font-size='26' fill='%23888'%3E%E2%99%AA%3C/text%3E%3C/svg%3E";

const state = {
    songs: [],
    title: "",
    isPlaylist: false,
    batchRunning: false
};

/* ---------- helpers ---------- */

function formatDuration(value) {
    const seconds = Math.round(Number(value) || 0);
    if (!seconds) return "";
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function setStatus(message, isError = false) {
    const status = $("status");
    status.textContent = message;
    status.classList.toggle("error", isError);
}

function friendlyError(error) {
    if (error instanceof UserError) return error.message;
    const message = String(error?.message || error || "");
    return message ? `Something went wrong: ${message.replace(/https?:\/\/\S+/g, "…").slice(0, 220)}` : "Something went wrong.";
}

function readOptions() {
    return {
        quality: $("opt-quality").value,
        metadata: $("opt-metadata").checked,
        lyrics: $("opt-lyrics").checked
    };
}

function saveBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 120000);
}

/* ---------- search ---------- */

$("paste-button").addEventListener("click", async () => {
    try {
        const text = await navigator.clipboard.readText();
        if (text) $("link-input").value = text.trim();
        $("link-input").focus();
    } catch {
        $("link-input").focus();
        setStatus("The browser blocked clipboard access. Paste the link into the box instead.");
    }
});

$("link-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const link = $("link-input").value.trim();
    if (!link) {
        setStatus("Paste a Spotify, YouTube or YouTube Music link first.", true);
        return;
    }

    const button = $("find-button");
    button.disabled = true;
    button.textContent = "Reading the link…";
    $("disc").classList.add("busy");
    setStatus("");

    try {
        const result = await loadLink(link);
        state.songs = result.songs.map((song) => ({
            ...song,
            options: readOptions(),
            state: "loading",
            message: "",
            match: null,
            file: null,
            built: null,
            progress: 0,
            el: null
        }));
        state.title = result.title;
        state.isPlaylist = result.isPlaylist;
        showResults();
        startQueues();
    } catch (error) {
        setStatus(friendlyError(error), true);
    } finally {
        button.disabled = false;
        button.textContent = "Find songs";
        $("disc").classList.remove("busy");
    }
});

$("back-button").addEventListener("click", () => {
    $("results-page").hidden = true;
    $("search-page").hidden = false;
    window.scrollTo(0, 0);
});

for (const input of [$("opt-metadata"), $("opt-lyrics"), $("opt-quality")]) {
    input.addEventListener("change", () => {
        for (const song of state.songs) {
            song.options = readOptions();
            // Lyrics and tags are chosen at build time, so a finished file has to be rebuilt.
            if (song.built) { song.built = null; song.state = song.match || song.file ? "ready" : "nofile"; }
        }
        for (const song of state.songs) updateRow(song);
        refreshSummary();
    });
}

/* ---------- the two background queues ---------- */

async function runQueue(items, concurrency, task) {
    let next = 0;
    const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
        while (next < items.length) {
            const item = items[next++];
            await task(item);
        }
    });
    await Promise.all(workers);
}

// The audio catalogues get two requests at a time, however many songs are in the list.
let audioSlots = 2;
const audioWaiting = [];

function takeAudioSlot() {
    if (audioSlots > 0) { audioSlots--; return Promise.resolve(); }
    return new Promise((resolve) => audioWaiting.push(resolve));
}

function releaseAudioSlot() {
    const next = audioWaiting.shift();
    if (next) next();
    else audioSlots++;
}

function startQueues() {
    // Song information three at a time; each song starts its own audio search as soon as its
    // information is in, so the list fills in from the top instead of waiting for the whole list.
    runQueue(state.songs, 3, async (song) => {
        try {
            await enrichSong(song);
            if (song.options.lyrics) {
                song.lyricsState = "loading";
                updateRow(song);
                try { song.lyrics = await fetchLyrics(song); } catch { song.lyrics = null; }
                song.lyricsState = song.lyrics ? "found" : "none";
            }
            song.state = "searching";
        } catch (error) {
            song.state = "error";
            song.message = friendlyError(error);
            updateRow(song);
            refreshSummary();
            return;
        }
        updateRow(song);
        refreshSummary();

        takeAudioSlot()
            .then(() => findAudioFor(song))
            .catch(() => {})
            .finally(() => { releaseAudioSlot(); refreshSummary(); });
        await politePause();
    });
}

async function findAudioFor(song) {
    song.state = "searching";
    song.message = "";
    updateRow(song);
    try {
        const match = await findAudio(song);
        if (match) {
            song.match = match;
            song.state = "ready";
            song.message = "";
        } else {
            song.match = null;
            song.state = "nofile";
            song.message = "No free recording of this song was found. Attach an audio file you own.";
        }
    } catch (error) {
        song.state = "nofile";
        song.message = `Could not search the audio catalogues (${friendlyError(error)}). You can attach a file.`;
    }
    updateRow(song);
    refreshSummary();
}

/* ---------- results ---------- */

function showResults() {
    $("search-page").hidden = true;
    $("results-page").hidden = false;
    $("results-title").textContent = state.title || (state.songs.length === 1 ? "Your song" : "Your songs");
    renderList();
    refreshSummary();
    window.scrollTo(0, 0);
}

function renderList() {
    const list = $("tracklist");
    list.replaceChildren();

    state.songs.forEach((song, index) => {
        const row = document.createElement("li");
        row.className = "track";

        const number = document.createElement("span");
        number.className = "track-number";
        number.textContent = song.trackNumber || index + 1;

        const cover = document.createElement("img");
        cover.className = "track-cover";
        cover.alt = "";
        cover.loading = "lazy";
        cover.referrerPolicy = "no-referrer";
        cover.src = PLACEHOLDER;
        cover.onerror = () => { cover.onerror = null; cover.src = PLACEHOLDER; };

        const info = document.createElement("div");
        info.className = "track-info";
        const title = document.createElement("h3");
        title.className = "track-title";
        const meta = document.createElement("p");
        meta.className = "track-meta";
        const badges = document.createElement("p");
        badges.className = "track-badges";
        const note = document.createElement("p");
        note.className = "track-note";
        info.append(title, meta, badges, note);

        const actions = document.createElement("div");
        actions.className = "track-actions";

        const preview = document.createElement("button");
        preview.type = "button";
        preview.className = "ghost tiny";
        preview.textContent = "Preview";
        preview.addEventListener("click", () => togglePreview(song, preview));

        const attach = document.createElement("button");
        attach.type = "button";
        attach.className = "ghost tiny";
        attach.textContent = "Use my file";
        const fileInput = document.createElement("input");
        fileInput.type = "file";
        fileInput.accept = "audio/*,.mp3,.m4a,.wav,.flac,.ogg";
        fileInput.hidden = true;
        fileInput.addEventListener("change", () => {
            const file = fileInput.files?.[0];
            if (!file) return;
            song.file = file;
            song.state = "ready";
            song.message = `Using ${file.name}`;
            updateRow(song);
            refreshSummary();
        });
        attach.addEventListener("click", () => fileInput.click());

        const download = document.createElement("button");
        download.type = "button";
        download.className = "primary tiny";
        download.textContent = "Download MP3";
        download.addEventListener("click", () => downloadSong(song));

        const progress = document.createElement("div");
        progress.className = "track-progress";
        const fill = document.createElement("span");
        progress.append(fill);

        actions.append(preview, attach, download);
        row.append(number, cover, info, actions, fileInput, progress);
        list.append(row);

        song.el = { row, cover, title, meta, badges, note, download, preview, attach, fileInput, fill, progress };
        updateRow(song);
    });
}

function updateRow(song) {
    const { el } = song;
    if (!el) return;

    el.title.textContent = song.title || "Loading…";
    const detail = [song.album, song.year].filter(Boolean).join(", ");
    el.meta.textContent = [song.artists?.join(", ") || song.artist, detail].filter(Boolean).join(" — ");

    const coverSrc = song.coverUrl || PLACEHOLDER;
    if (el.cover.getAttribute("src") !== coverSrc) el.cover.src = coverSrc;

    // badges: duration, genre, lyrics, audio source
    el.badges.replaceChildren();
    const addBadge = (text, kind = "") => {
        if (!text) return;
        const badge = document.createElement("span");
        badge.className = `badge ${kind}`.trim();
        badge.textContent = text;
        el.badges.append(badge);
    };
    addBadge(formatDuration(song.duration));
    addBadge(song.genre);
    if (song.explicit) addBadge("explicit");
    if (song.options?.lyrics) {
        addBadge(song.lyricsState === "loading" ? "lyrics…" : song.lyrics ? "lyrics" : song.lyricsState === "none" ? "no lyrics" : "");
    }
    if (song.file) addBadge(SOURCES.local.label, "source-local");
    else if (song.match) addBadge(SOURCES[song.match.source]?.label || song.match.source, "source-free");

    // note + action state
    let note = "";
    let buttonText = "Download MP3";
    let disabled = false;

    switch (song.state) {
        case "loading":
            note = "Reading song information…";
            buttonText = "Please wait";
            disabled = true;
            break;
        case "searching":
            note = "Searching the free catalogues…";
            buttonText = "Please wait";
            disabled = true;
            break;
        case "ready":
            note = song.message || (song.match ? `Found on ${SOURCES[song.match.source]?.label || song.match.source}` : "");
            break;
        case "nofile":
            note = song.message;
            buttonText = "Choose a file";
            el.attach.classList.add("attention");
            break;
        case "working":
            note = song.message || "Working…";
            buttonText = "Working…";
            disabled = true;
            break;
        case "done":
            note = song.message || "Saved to your device";
            buttonText = "Download again";
            break;
        case "error":
            note = song.message || "Something went wrong.";
            buttonText = "Try again";
            break;
    }

    if (song.state !== "nofile") el.attach.classList.remove("attention");
    el.note.textContent = note;
    el.note.classList.toggle("error", song.state === "error" || song.state === "nofile");
    el.download.textContent = buttonText;
    el.download.disabled = disabled;
    el.preview.hidden = !song.previewUrl;
    el.row.dataset.state = song.state;
    el.fill.style.width = `${Math.round((song.progress || 0) * 100)}%`;
    el.progress.classList.toggle("active", song.state === "working");
}

function togglePreview(song, button) {
    if (!song.previewUrl) return;
    if (song.audio) {
        song.audio.pause();
        song.audio = null;
        button.textContent = "Preview";
        return;
    }
    const audio = new Audio(song.previewUrl);
    song.audio = audio;
    button.textContent = "Stop";
    audio.addEventListener("ended", () => {
        song.audio = null;
        button.textContent = "Preview";
    });
    audio.play().catch(() => {
        song.audio = null;
        button.textContent = "Preview";
        song.message = "The preview could not be played.";
        updateRow(song);
    });
}

function refreshSummary() {
    const songs = state.songs;
    if (!songs.length) return;

    const ready = songs.filter((s) => s.state === "ready").length;
    const waiting = songs.filter((s) => s.state === "loading" || s.state === "searching").length;
    const missing = songs.filter((s) => s.state === "nofile").length;
    const done = songs.filter((s) => s.state === "done").length;

    const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
    const parts = [count(songs.length, "song", "songs")];
    if (done) parts.push(`${done} saved`);
    if (ready) parts.push(`${ready} ready`);
    if (missing) parts.push(count(missing, "needs a file", "need a file"));
    if (waiting) parts.push(`${waiting} still working`);
    $("results-summary").textContent = parts.join(" · ");

    const downloadable = songs.filter((s) => s.state === "ready" || s.state === "done").length;
    $("batch").hidden = songs.length <= 1;
    $("zip-button").disabled = state.batchRunning || downloadable === 0;
    $("all-button").disabled = state.batchRunning || downloadable === 0;
    $("zip-button").textContent = state.batchRunning ? "Working…" : `Save library as ZIP (${downloadable})`;
}

/* ---------- building one song ---------- */

async function buildSong(song) {
    if (song.built) return song.built;
    if (!song.match && !song.file) throw new Error("No audio for this song yet.");

    song.state = "working";
    song.progress = 0;
    updateRow(song);

    const result = await buildTrack({
        song,
        match: song.file ? null : song.match,
        file: song.file,
        options: song.options,
        onStage: (message, fraction) => {
            song.message = fraction == null ? message : `${message} ${Math.round(fraction * 100)}%`;
            if (fraction != null) song.progress = fraction;
            updateRow(song);
        }
    });

    song.built = result;
    song.state = "done";
    song.message = song.file ? "Tagged your file" : "Saved to your device";
    song.progress = 1;
    updateRow(song);
    refreshSummary();
    return result;
}

async function downloadSong(song) {
    if (song.state === "working" || song.state === "loading" || song.state === "searching") return;
    if (song.state === "nofile") {
        song.el.fileInput.click();
        return;
    }
    try {
        const result = await buildSong(song);
        saveBlob(result.blob, result.filename);
    } catch (error) {
        song.state = song.match || song.file ? "ready" : "nofile";
        song.message = friendlyError(error);
        song.progress = 0;
        updateRow(song);
        refreshSummary();
    }
}

/* ---------- the whole library ---------- */

const textBytes = (text) => new TextEncoder().encode(text);

function playlistFile(songs) {
    const lines = ["#EXTM3U"];
    songs.forEach((song, index) => {
        const seconds = Math.round(Number(song.duration) || 0);
        lines.push(`#EXTINF:${seconds},${song.artists?.join(", ") || song.artist} - ${song.title}`);
        lines.push(libraryPath(song, index));
    });
    return lines.join("\n") + "\n";
}

function libraryJson(songs, results) {
    return JSON.stringify({
        generated: new Date().toISOString(),
        tracks: results.map(({ song, result }, index) => ({
            file: libraryPath(song, index),
            title: song.title,
            artists: song.artists,
            albumArtist: song.albumArtist || song.artists?.[0] || "",
            album: song.album,
            year: song.year,
            track: song.trackNumber || index + 1,
            genre: song.genre,
            duration: song.duration,
            lyrics: !!result.sidecars.lyrics,
            audioSource: song.file ? "user file" : (SOURCES[song.match?.source]?.label || ""),
            licence: song.match?.licence || "",
            linkSource: song.source,
            linkId: song.id
        }))
    }, null, 2);
}

async function saveLibraryZip(songs) {
    const results = [];
    for (const song of songs) {
        try {
            results.push({ song, result: await buildSong(song) });
        } catch (error) {
            song.message = friendlyError(error);
            updateRow(song);
        }
        await wait(120);
    }
    if (!results.length) throw new Error("Nothing could be built.");

    const files = [];
    for (const [index, { song, result }] of results.entries()) {
        const folder = libraryPath(song, index).split("/").slice(0, -1).join("/");
        files.push({ path: libraryPath(song, index), data: new Uint8Array(await result.blob.arrayBuffer()) });
        if (result.sidecars.cover) files.push({ path: `${folder}/cover.jpg`, data: result.sidecars.cover });
        if (result.sidecars.lyrics) {
            files.push({ path: `${folder}/lyrics.${result.sidecars.synced ? "lrc" : "txt"}`, data: textBytes(result.sidecars.lyrics) });
        }
    }
    files.push({ path: "playlist.m3u", data: textBytes(playlistFile(results.map((entry) => entry.song))) });
    files.push({ path: "library.json", data: textBytes(libraryJson(results.map((entry) => entry.song), results)) });

    const zip = makeZip(files);
    const name = (state.title || "library").replace(/[<>:"/\\|?*\x00-\x1f]/g, "").trim().slice(0, 60) || "library";
    saveBlob(zip, `${name}.zip`);
    return results.length;
}

$("zip-button").addEventListener("click", async () => {
    if (state.batchRunning) return;
    state.batchRunning = true;
    refreshSummary();
    const queue = state.songs.filter((song) => song.state === "ready" || song.state === "done");
    try {
        $("batch-status").textContent = `Building ${queue.length} song${queue.length === 1 ? "" : "s"}…`;
        const count = await saveLibraryZip(queue);
        $("batch-status").textContent = `Saved ${count} song${count === 1 ? "" : "s"} as a ZIP.`;
    } catch (error) {
        $("batch-status").textContent = friendlyError(error);
    } finally {
        state.batchRunning = false;
        refreshSummary();
    }
});

$("all-button").addEventListener("click", async () => {
    if (state.batchRunning) return;
    state.batchRunning = true;
    refreshSummary();
    try {
        for (const song of state.songs) {
            if (song.state !== "ready") continue;
            await downloadSong(song);
            await wait(800);
        }
        $("batch-status").textContent = "Done.";
    } finally {
        state.batchRunning = false;
        refreshSummary();
    }
});
