// Reading links: YouTube (through the youtubei.js library), Spotify pages, and lyrics.

import { proxiedFetch, fetchText, fetchJson, wait } from "./net.js";
import { YOUTUBE_API_KEY } from "./config.js";
import { createSongTitle, looseMatch, orderResults, pickBest } from "./matching.js";

export class UserError extends Error {}

const YOUTUBE_LIBRARY = "https://cdn.jsdelivr.net/npm/youtubei.js@18.3.0/bundle/browser.js";
export const MAX_PLAYLIST_SONGS = 100;

const YOUTUBE_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be"]);
const SPOTIFY_HOSTS = new Set(["open.spotify.com"]);
const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

/* ---------- links ---------- */

export function parseLink(raw) {
    let url;
    try { url = new URL(String(raw).trim()); } catch { throw new UserError("That does not look like a link."); }
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new UserError("That does not look like a link.");
    const host = url.hostname.toLowerCase();

    if (SPOTIFY_HOSTS.has(host)) {
        const match = url.pathname.match(/\/(track|playlist)\/([A-Za-z0-9]+)/);
        if (!match) throw new UserError("Only Spotify song and playlist links are supported.");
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

    throw new UserError("Please enter a Spotify, YouTube, or YouTube Music link.");
}

/* ---------- YouTube library ---------- */

let youtubePromise = null;
let youtubePlayerPromise = null;

function createSession(retrievePlayer) {
    return (async () => {
        const { Innertube } = await import(YOUTUBE_LIBRARY);
        return Innertube.create({ fetch: proxiedFetch, retrieve_player: retrievePlayer });
    })();
}

export function getYouTube() {
    if (!youtubePromise) {
        youtubePromise = createSession(false).catch((error) => { youtubePromise = null; throw error; });
    }
    return youtubePromise;
}

// A second session that also downloads YouTube's player script (about 2 MB), needed to unlock some links.
// It is only created when the normal clients fail.
export function getYouTubeWithPlayer() {
    if (!youtubePlayerPromise) {
        youtubePlayerPromise = createSession(true).catch((error) => { youtubePlayerPromise = null; throw error; });
    }
    return youtubePlayerPromise;
}

const NOISE = /\s*[(\[]\s*(?:official|lyrics?|lyric video|audio|video|music video|visuali[sz]er|hd|hq|4k|remaster(?:ed)?|explicit)[^)\]]*[)\]]/gi;

// "Rick Astley - Never Gonna Give You Up (Official Video)" -> artist + title
function cleanTitle(rawTitle, channel) {
    let title = String(rawTitle || "Unknown title").replace(NOISE, "").replace(/\s+/g, " ").trim();
    let artist = String(channel || "").replace(/\s*-\s*Topic$/i, "").replace(/VEVO$/i, "").trim();
    const parts = title.split(/\s+[-–—]\s+/);
    if (parts.length >= 2 && parts[0].length < 60) {
        artist = parts[0].trim();
        title = parts.slice(1).join(" - ").trim();
    }
    return { title: title || String(rawTitle), artist: artist || "Unknown artist" };
}

function makeSong({ rawTitle, channel, videoId = "", duration = 0, album = "", year = "", coverUrl = "" }) {
    const { title, artist } = cleanTitle(rawTitle, channel);
    return {
        title, artist, album, year, duration, videoId,
        coverUrl: coverUrl || (videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : ""),
        lyrics: undefined
    };
}

async function getYouTubeVideo(videoId) {
    const yt = await getYouTube();
    let details = {};

    // Title and channel: try the phone-app client, then the normal one, then YouTube's simple oEmbed page.
    for (const options of [{ client: "ANDROID_VR" }, undefined]) {
        try {
            const info = await yt.getBasicInfo(videoId, options);
            if (info.basic_info?.title) { details = info.basic_info; break; }
        } catch { /* try the next way */ }
    }
    if (!details.title) {
        try {
            const watchUrl = encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`);
            const data = await fetchJson(`https://www.youtube.com/oembed?url=${watchUrl}&format=json`);
            details = { title: data.title, author: data.author_name };
        } catch { /* handled below */ }
    }
    if (!details.title) throw new UserError("This video is unavailable.");

    return makeSong({
        rawTitle: details.title,
        channel: details.author,
        videoId,
        duration: Number(details.duration) || 0
    });
}

async function getYouTubePlaylist(listId) {
    const yt = await getYouTube();
    let playlist = await yt.getPlaylist(listId);
    const title = playlist.info?.title || "Your playlist";
    const songs = [];

    const take = (items) => {
        for (const item of items || []) {
            const videoId = item.id || item.video_id || item.content_id;
            const rawTitle = item.title?.text || item.metadata?.title?.text || "";
            if (!/^[\w-]{11}$/.test(videoId || "") || !rawTitle || /^\[(Deleted|Private) video\]$/i.test(rawTitle)) continue;
            songs.push(makeSong({
                rawTitle,
                channel: item.author?.name || "",
                videoId,
                duration: Number(item.duration?.seconds) || 0
            }));
        }
    };

    take(playlist.items);
    while (songs.length < MAX_PLAYLIST_SONGS && playlist.has_continuation) {
        playlist = await playlist.getContinuation();
        take(playlist.items);
    }
    if (!songs.length) throw new UserError("No songs were found in this playlist.");
    return { title, songs: songs.slice(0, MAX_PLAYLIST_SONGS) };
}

// Short, readable version of an error (the library puts the whole request address in its messages).
export function describeError(error) {
    const message = String(error?.message || error || "").replace(/https?:\/\/\S+/g, "…");
    const info = typeof error?.info === "string" ? " - " + error.info.replace(/\s+/g, " ").slice(0, 140) : "";
    return (message + info).slice(0, 520);
}

/* ---------- finding a Spotify song on YouTube (same method as spotDL) ---------- */

// Public Piped servers: they search YouTube for us and allow requests straight from a browser.
// spotDL itself offers Piped as one of its search providers.
const PIPED_SERVERS = [
    "https://pipedapi.adminforge.de",
    "https://api.piped.private.coffee",
    "https://pipedapi.reallyaweso.me",
    "https://pipedapi.ducks.party",
    "https://pipedapi.drgns.space",
    "https://pipedapi.owo.si",
    "https://piped-api.privacy.com.de",
    "https://api.piped.yt"
];

// Request made by the visitor's own browser (not through our proxy).
async function fetchJsonDirect(url, timeoutMs = 6000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok) {
            let detail = "";
            try { detail = (await response.json())?.error?.message || ""; } catch { /* not json */ }
            throw new Error(detail || `HTTP ${response.status}`);
        }
        return await response.json();
    } catch (error) {
        throw new Error(error?.name === "AbortError" ? "timed out" : (error?.message || "network error"));
    } finally {
        clearTimeout(timer);
    }
}

// Auto-generated "Artist - Topic" channels carry official audio, and the channel name is the artist.
function withTopicArtist(result) {
    const match = /^(.*?)\s*-\s*Topic$/i.exec(result.author || "");
    return match && !result.artists ? { ...result, artists: [match[1].trim()] } : result;
}

// Every search function returns results in the same shape:
// { id, name, artists: [..] | null, author, duration, verified, album, views }
// "verified" means an official song entry (YouTube Music "songs"), like in spotDL.

async function searchDataApi(query) {
    const params = new URLSearchParams({
        part: "snippet", type: "video", videoCategoryId: "10", maxResults: "10", q: query, key: YOUTUBE_API_KEY
    });
    const data = await fetchJsonDirect(`https://www.googleapis.com/youtube/v3/search?${params}`);
    return (data.items || [])
        .filter((item) => item.id?.videoId)
        .map((item) => withTopicArtist({
            id: item.id.videoId, name: item.snippet?.title || "", artists: null,
            author: item.snippet?.channelTitle || "", duration: 0, verified: false, album: null, views: null
        }));
}

let pipedServer = null; // the server that answered last time

async function pipedSearch(query, filter) {
    const others = PIPED_SERVERS.filter((server) => server !== pipedServer).sort(() => Math.random() - 0.5);
    const servers = [pipedServer, ...others].filter(Boolean).slice(0, 5);
    let lastError = null;
    for (const server of servers) {
        try {
            const data = await fetchJsonDirect(`${server}/search?${new URLSearchParams({ q: query, filter })}`);
            pipedServer = server;
            const verified = filter === "music_songs";
            return (data.items || [])
                .filter((item) => item.type === "stream" && typeof item.title === "string" && typeof item.uploaderName === "string")
                .map((item) => withTopicArtist({
                    id: new URLSearchParams(String(item.url || "").split("?")[1] || "").get("v") || "",
                    name: item.title,
                    artists: verified ? [item.uploaderName] : null,
                    author: item.uploaderName,
                    duration: typeof item.duration === "number" ? Math.max(0, item.duration) : 0,
                    verified,
                    album: null,
                    views: Number.isFinite(Number(item.views)) ? Number(item.views) : null
                }))
                .filter((item) => /^[\w-]{11}$/.test(item.id));
        } catch (error) {
            lastError = error;
            if (pipedServer === server) pipedServer = null;
        }
    }
    throw lastError || new Error("no server answered");
}

// YouTube Music through our proxy (often blocked for server addresses).
async function musicSearch(query, type) {
    const yt = await getYouTube();
    const results = await yt.music.search(query, { type });
    const found = [];
    for (const shelf of results.contents || []) {
        for (const item of shelf.contents || []) {
            const artists = (item.artists || []).map((artist) => artist.name).filter(Boolean);
            if (!/^[\w-]{11}$/.test(item.id || "") || !artists.length) continue;
            found.push({
                id: item.id, name: String(item.title || ""), artists, author: artists[0],
                duration: Number(item.duration?.seconds) || 0, verified: type === "song",
                album: item.album?.name || null, views: null
            });
        }
    }
    return found;
}

// Normal YouTube search through our proxy (often blocked for server addresses).
async function webSearch(query) {
    const yt = await getYouTube();
    const results = await yt.search(query, { type: "video" });
    return (results.results || [])
        .filter((node) => /^[\w-]{11}$/.test(node.video_id || ""))
        .map((node) => withTopicArtist({
            id: node.video_id, name: node.title?.text || "", artists: null, author: node.author?.name || "",
            duration: Number(node.duration?.seconds) || 0, verified: false, album: null, views: null
        }));
}

// Like spotDL: ask for "songs" first, then "videos". Each provider is tried in turn.
function searchProviders() {
    const providers = [];
    if (YOUTUBE_API_KEY) providers.push({ name: "YouTube API", passes: [searchDataApi] });
    providers.push(
        { name: "Piped", passes: [(q) => pipedSearch(q, "music_songs"), (q) => pipedSearch(q, "music_videos")] },
        { name: "YouTube Music", passes: [(q) => musicSearch(q, "song"), (q) => musicSearch(q, "video")] },
        { name: "YouTube", passes: [webSearch] }
    );
    return providers;
}

function rememberedMatch(songId, newValue) {
    const key = `ytmatch2:${songId}`;
    try {
        if (newValue) { localStorage.setItem(key, JSON.stringify(newValue)); return newValue; }
        return JSON.parse(localStorage.getItem(key) || "null");
    } catch { return null; }
}

let searchGate = Promise.resolve();
function waitForTurn(pauseMs = 400) {
    const turn = searchGate.then(() => wait(pauseMs));
    searchGate = turn.catch(() => {});
    return turn;
}

const splitArtists = (text) => String(text || "").split(/,\s+/).map((name) => name.trim()).filter(Boolean);

// Finds the best YouTube video for a Spotify song, scored with spotDL's matching rules.
async function findOnYouTube(song) {
    const remembered = song.id ? rememberedMatch(song.id) : null;
    if (remembered?.id) return remembered;

    const wanted = {
        name: song.title,
        artists: splitArtists(song.artist).length ? splitArtists(song.artist) : [song.artist || "Unknown artist"],
        album: song.album,
        duration: song.duration
    };
    const query = createSongTitle(wanted.name, wanted.artists).toLowerCase();
    await waitForTurn();

    const failures = [];
    const everything = [];
    let sawResults = false;
    for (const provider of searchProviders()) {
        const scored = [];
        for (const pass of provider.passes) {
            let results;
            try {
                results = await pass(query);
            } catch (error) {
                failures.push(`${provider.name}: ${describeError(error)}`);
                break; // this provider is not answering, move to the next one
            }
            if (results.length) { sawResults = true; everything.push(...results); }

            const best = pickBest(orderResults(results, wanted));
            // A verified song with a score of 80 or more is almost certainly the right one.
            if (best && best.score >= 80 && best.result.verified) return keepMatch(song, best);
            scored.push(...orderResults(results, wanted));
        }
        if (scored.length) return keepMatch(song, pickBest(scored));
    }

    if (sawResults) {
        const guess = looseMatch(everything, wanted);
        if (guess) return keepMatch(song, guess);
        throw new UserError("No good match was found for this song on YouTube. You can paste its YouTube link instead.");
    }
    throw new UserError(
        "Could not search YouTube for this song. You can paste its YouTube link instead. (" +
        failures.join(" | ").slice(0, 400) + ")"
    );
}

function keepMatch(song, best) {
    const match = {
        id: best.result.id,
        duration: best.result.duration,
        label: [best.result.name, best.result.author].filter(Boolean).join(" - ").slice(0, 90)
    };
    if (song.id) rememberedMatch(song.id, match);
    return match;
}

/* ---------- Spotify ---------- */

const SPOTIFY_HEADERS = { "user-agent": BROWSER_UA };

function spotifySong(fields) {
    return {
        id: "", title: "", artist: "Unknown artist", album: "", year: "",
        duration: 0, videoId: "", coverUrl: "", lyrics: undefined, ...fields
    };
}

const cleanArtists = (text) => String(text || "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
const firstCover = (value) => (JSON.stringify(value || {}).match(/https:\/\/i\.scdn\.co\/image\/[A-Za-z0-9]+/) || [""])[0];

// Spotify's embed pages carry the song data as JSON, which is more reliable than the normal pages.
async function readEmbed(type, id) {
    const html = await fetchText(`https://open.spotify.com/embed/${type}/${id}`, SPOTIFY_HEADERS);
    const match = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
    const entity = match ? JSON.parse(match[1])?.props?.pageProps?.state?.data?.entity : null;
    if (!entity) throw new Error("Spotify did not return the song data.");
    return entity;
}

// Normal page: title, artist, album, year and cover from the page's meta tags.
async function readSpotifyTrackFromPage(id) {
    const html = await fetchText(`https://open.spotify.com/track/${id}`, SPOTIFY_HEADERS);
    const doc = new DOMParser().parseFromString(html, "text/html");
    const og = (name) => doc.querySelector(`meta[property="${name}"]`)?.getAttribute("content") || "";

    const title = og("og:title");
    const description = og("og:description");
    if (!title || !description) throw new UserError("Spotify did not provide enough song information.");

    const parts = description.split("·").map((part) => part.trim()).filter(Boolean);
    let year = "";
    for (const part of [...parts].reverse()) {
        const match = part.match(/\b(19|20)\d{2}\b/);
        if (match) { year = match[0]; break; }
    }
    return spotifySong({
        id, title, artist: parts[0] || "Unknown artist", album: parts[1] || title, year, coverUrl: og("og:image")
    });
}

// Embed page: title, artists, length, year and cover (no album name).
async function readSpotifyTrackFromEmbed(id) {
    const entity = await readEmbed("track", id);
    const title = entity.name || entity.title;
    if (!title) throw new UserError("Spotify did not provide enough song information.");
    const artists = Array.isArray(entity.artists) && entity.artists.length
        ? entity.artists.map((artist) => artist.name).filter(Boolean).join(", ")
        : cleanArtists(entity.subtitle);
    const release = typeof entity.releaseDate === "string" ? entity.releaseDate : (entity.releaseDate?.isoString || "");
    return spotifySong({
        id, title,
        artist: artists || "Unknown artist",
        year: (release.match(/^\d{4}/) || [""])[0],
        duration: Math.round((Number(entity.duration) || 0) / 1000),
        coverUrl: firstCover(entity)
    });
}

async function readSpotifyTrack(id) {
    try {
        return await readSpotifyTrackFromPage(id);
    } catch (pageError) {
        try { return await readSpotifyTrackFromEmbed(id); } catch { throw pageError; }
    }
}

async function mapLimit(items, limit, task) {
    const results = new Array(items.length);
    let next = 0;
    const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
        while (next < items.length) {
            const index = next++;
            try { results[index] = await task(items[index]); } catch { results[index] = null; }
        }
    });
    await Promise.all(workers);
    return results;
}

async function readSpotifyPlaylist(id) {
    // 1) The embed page lists the songs directly.
    try {
        const entity = await readEmbed("playlist", id);
        const songs = (entity.trackList || [])
            .filter((track) => /^spotify:track:/.test(track.uri || "") && track.title)
            .slice(0, MAX_PLAYLIST_SONGS)
            .map((track) => spotifySong({
                id: track.uri.split(":")[2],
                title: track.title,
                artist: cleanArtists(track.subtitle) || "Unknown artist",
                duration: Math.round((Number(track.duration) || 0) / 1000)
            }));
        if (songs.length) return { title: entity.name || entity.title || "Your playlist", songs };
    } catch { /* fall back to the normal page below */ }

    // 2) Fallback: find the song links in the normal page and read each song page.
    const html = await fetchText(`https://open.spotify.com/playlist/${id}`, SPOTIFY_HEADERS);
    const doc = new DOMParser().parseFromString(html, "text/html");
    const title = doc.querySelector('meta[property="og:title"]')?.getAttribute("content") || "Your playlist";

    const ids = [...new Set([...html.matchAll(/(?:spotify:track:|\/track\/)([A-Za-z0-9]{22})/g)].map((m) => m[1]))]
        .slice(0, MAX_PLAYLIST_SONGS);
    if (!ids.length) {
        throw new UserError("Could not read this playlist. Make sure it is public, or try a link to a single song.");
    }
    const songs = (await mapLimit(ids, 4, readSpotifyTrack)).filter(Boolean);
    if (!songs.length) throw new UserError("Could not extract songs from this playlist.");
    return { title, songs };
}

/* ---------- public API ---------- */

export async function loadLink(rawUrl) {
    const link = parseLink(rawUrl);
    switch (link.kind) {
        case "youtube-video":
            return { isPlaylist: false, title: "", songs: [await getYouTubeVideo(link.id)] };
        case "youtube-playlist":
            return { isPlaylist: true, ...(await getYouTubePlaylist(link.id)) };
        case "spotify-track":
            return { isPlaylist: false, title: "", songs: [await readSpotifyTrack(link.id)] };
        default:
            return { isPlaylist: true, ...(await readSpotifyPlaylist(link.id)) };
    }
}

// Lyrics from LRCLIB, plain text without timestamps.
export async function fetchLyrics(song) {
    if (!song.title) return null;
    const attempts = [
        { track_name: song.title, artist_name: song.artist },
        { track_name: song.title }
    ];
    for (const params of attempts) {
        const list = await fetchJson(
            "https://lrclib.net/api/search?" + new URLSearchParams(params),
            { "user-agent": "SongDownloader/2.0" }
        );
        const matches = (Array.isArray(list) ? list : []).filter((entry) =>
            entry.duration != null && song.duration && Math.abs(entry.duration - song.duration) <= 2
        );
        if (!matches.length) continue;
        const best = matches.reduce((a, b) =>
            Math.abs(b.duration - song.duration) < Math.abs(a.duration - song.duration) ? b : a);
        const text = best.plainLyrics || (best.syncedLyrics || "").replace(/^\[[^\]]*\]\s*/gm, "");
        if (text) return text;
    }
    return null;
}

// Makes a song ready: finds its YouTube video if needed, and checks for lyrics.
export async function resolveSong(song, { lyrics }) {
    // Songs from a Spotify playlist arrive without a cover or album: fetch them from the song's own page.
    if (song.id && !song.coverUrl) {
        try {
            const details = await readSpotifyTrackFromPage(song.id);
            song.coverUrl = details.coverUrl;
            song.album = song.album || details.album;
            song.year = song.year || details.year;
        } catch { /* the YouTube thumbnail is used instead */ }
    }

    if (song.id && !song.duration) {
        try { song.duration = (await readSpotifyTrackFromEmbed(song.id)).duration; } catch { /* length stays unknown */ }
    }

    if (!song.videoId) {
        const match = await findOnYouTube(song);
        song.videoId = match.id;
        song.matchLabel = match.label || "";
        // Spotify's length is the studio version, which is what lyrics are matched against.
        song.duration = song.duration || match.duration;
    }
    if (!song.coverUrl) song.coverUrl = `https://i.ytimg.com/vi/${song.videoId}/hqdefault.jpg`;

    if (lyrics && song.lyrics === undefined) {
        try { song.lyrics = await fetchLyrics(song); } catch { song.lyrics = null; }
    }
}
