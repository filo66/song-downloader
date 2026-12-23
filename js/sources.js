// Reading links: YouTube (through the youtubei.js library), Spotify pages, and lyrics.

import { proxiedFetch, fetchText, fetchJson } from "./net.js";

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

export function getYouTube() {
    if (!youtubePromise) {
        youtubePromise = (async () => {
            const { Innertube } = await import(YOUTUBE_LIBRARY);
            return Innertube.create({ fetch: proxiedFetch, retrieve_player: false });
        })().catch((error) => { youtubePromise = null; throw error; });
    }
    return youtubePromise;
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
    let info;
    try {
        info = await yt.getBasicInfo(videoId, { client: "ANDROID_VR" });
    } catch {
        info = await yt.getBasicInfo(videoId);
    }
    const details = info.basic_info || {};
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

// Used for Spotify songs: find the matching YouTube video.
async function findOnYouTube(song) {
    const yt = await getYouTube();
    const results = await yt.search(`${song.artist} ${song.title}`.trim(), { type: "video" });
    const wantedArtist = song.artist.toLowerCase();

    const candidates = (results.results || [])
        .filter((node) => /^[\w-]{11}$/.test(node.video_id || ""))
        .map((node) => {
            const seconds = Number(node.duration?.seconds) || 0;
            const channel = node.author?.name || "";
            const title = node.title?.text || "";
            let score = 0;
            if (/- Topic$/i.test(channel)) score += 2;
            if (wantedArtist && (channel + " " + title).toLowerCase().includes(wantedArtist)) score += 1;
            if (seconds >= 60 && seconds <= 900) score += 1;
            return { id: node.video_id, seconds, score };
        });

    if (!candidates.length) throw new UserError("No matching YouTube video found.");
    const best = candidates.reduce((a, b) => (b.score > a.score ? b : a));
    return { id: best.id, duration: best.seconds };
}

/* ---------- Spotify ---------- */

async function readSpotifyTrack(id) {
    const html = await fetchText(`https://open.spotify.com/track/${id}`, { "user-agent": BROWSER_UA });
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
    return {
        title,
        artist: parts[0] || "Unknown artist",
        album: parts[1] || title,
        year,
        duration: 0,
        videoId: "",
        coverUrl: og("og:image"),
        lyrics: undefined
    };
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
    const html = await fetchText(`https://open.spotify.com/playlist/${id}`, { "user-agent": BROWSER_UA });
    const doc = new DOMParser().parseFromString(html, "text/html");
    const title = doc.querySelector('meta[property="og:title"]')?.getAttribute("content") || "Your playlist";

    const ids = [...new Set([...html.matchAll(/(?:spotify:track:|\/track\/)([A-Za-z0-9]{22})/g)].map((m) => m[1]))]
        .slice(0, MAX_PLAYLIST_SONGS);
    if (!ids.length) throw new UserError("Could not read playlist songs. Make sure the playlist is public.");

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
    if (!song.videoId) {
        const match = await findOnYouTube(song);
        song.videoId = match.id;
        song.duration = match.duration;
    }
    if (lyrics && song.lyrics === undefined) {
        try { song.lyrics = await fetchLyrics(song); } catch { song.lyrics = null; }
    }
}
