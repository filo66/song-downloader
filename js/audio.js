// Downloading the audio, converting it to MP3 with ffmpeg.wasm, and writing the tags.
// Everything here runs in the visitor's browser.

import { proxiedFetch, wait } from "./net.js";
import { getYouTube, getYouTubeWithPlayer, fetchLyrics } from "./sources.js";

// Libraries are loaded from jsDelivr, with unpkg as a backup for the large ffmpeg files.
const CDN = "https://cdn.jsdelivr.net/npm";
const CDN_BACKUP = "https://unpkg.com";
// The two small ffmpeg.wasm wrapper files live in this repo (vendor/ffmpeg) because a browser
// refuses to start a worker from another domain. The big files come from the CDN.
const FFMPEG_URL = "/vendor/ffmpeg/ffmpeg.js";
const CORE_JS_PATH = "@ffmpeg/core@0.12.10/dist/umd/ffmpeg-core.js";
const CORE_WASM_PATH = "@ffmpeg/core@0.12.10/dist/umd/ffmpeg-core.wasm";
const ID3_URL = `${CDN}/browser-id3-writer@6.3.1/dist/browser-id3-writer.mjs`;

// YouTube "clients" (apps) that can return audio links, tried in order.
// The first three give direct links; the others may need YouTube's player script to unlock the link.
const CLIENTS = ["ANDROID_VR", "IOS", "ANDROID", "MWEB", "TV_EMBEDDED", "WEB_EMBEDDED", "WEB_CREATOR", "TV"];
const DIRECT_LINK_CLIENTS = new Set(["ANDROID_VR", "IOS", "ANDROID"]);
const CHUNK_SIZE = 2 * 1024 * 1024;

/* ---------- downloading ---------- */

async function fetchInChunks(url, totalBytes, onFraction) {
    const parts = [];
    let received = 0;

    while (!totalBytes || received < totalBytes) {
        let chunk = null;
        let lastError = null;
        for (let attempt = 0; attempt < 3 && !chunk; attempt++) {
            try {
                const response = await proxiedFetch(`${url}&range=${received}-${received + CHUNK_SIZE - 1}`);
                if (!response.ok) throw new Error(`YouTube refused the download (HTTP ${response.status})`);
                chunk = new Uint8Array(await response.arrayBuffer());
            } catch (error) {
                lastError = error;
                await wait(600 * (attempt + 1));
            }
        }
        if (!chunk) throw lastError;
        if (!chunk.length) break;

        parts.push(chunk);
        received += chunk.length;
        onFraction(totalBytes ? Math.min(received / totalBytes, 1) : 0);
        if (!totalBytes && chunk.length < CHUNK_SIZE) break;
    }

    const audio = new Uint8Array(received);
    let offset = 0;
    for (const part of parts) { audio.set(part, offset); offset += part.length; }
    return audio;
}

// Short text for why a client gave nothing, e.g. "LOGIN_REQUIRED (Sign in to confirm you're not a bot)".
function whyNoAudio(info) {
    const status = info.playability_status;
    const reason = status?.reason ? ` (${String(status.reason).replace(/\s+/g, " ").slice(0, 70)})` : "";
    return `${status?.status || "no data"}${reason}`;
}

async function audioLink(yt, videoId, client) {
    const info = await yt.getBasicInfo(videoId, { client });
    if (!info.streaming_data) throw new Error(whyNoAudio(info));

    const format = info.chooseFormat({ type: "audio", quality: "best" });
    // Links from the phone-app clients work as they are. The others may be scrambled and need the player script.
    if (format.url && (DIRECT_LINK_CLIENTS.has(client) || !/[?&]n=/.test(format.url))) return format;
    const player = (await getYouTubeWithPlayer()).session.player;
    return { url: await format.decipher(player), content_length: format.content_length };
}

async function downloadAudio(videoId, onFraction) {
    const yt = await getYouTube();
    const reasons = new Map(); // reason -> clients that gave it

    for (const client of CLIENTS) {
        try {
            const format = await audioLink(yt, videoId, client);
            if (!format?.url) throw new Error("no link");
            return await fetchInChunks(format.url, Number(format.content_length) || 0, onFraction);
        } catch (error) {
            const reason = String(error?.message || error).replace(/https?:\/\/\S+/g, "...").slice(0, 120);
            reasons.set(reason, [...(reasons.get(reason) || []), client]);
        }
    }

    const summary = [...reasons].map(([reason, clients]) => `${clients.join(", ")}: ${reason}`).join(" | ");
    throw new Error("YouTube would not give us this audio. " + summary);
}

/* ---------- ffmpeg.wasm ---------- */

let ffmpegPromise = null;

function loadScript(src) {
    return new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = src;
        script.onload = resolve;
        script.onerror = () => reject(new Error("Could not load " + src));
        document.head.append(script);
    });
}

async function toBlobURL(path, type) {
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
    throw new Error(`Could not download the converter (${lastError?.message || "network error"}).`);
}

function getFFmpeg() {
    if (!ffmpegPromise) {
        ffmpegPromise = (async () => {
            await loadScript(FFMPEG_URL);
            const ffmpeg = new window.FFmpegWASM.FFmpeg();
            // The core files are fetched as blobs so the worker can load them.
            await ffmpeg.load({
                coreURL: await toBlobURL(CORE_JS_PATH, "text/javascript"),
                wasmURL: await toBlobURL(CORE_WASM_PATH, "application/wasm")
            });
            return ffmpeg;
        })().catch((error) => { ffmpegPromise = null; throw error; });
    }
    return ffmpegPromise;
}

// The converter handles one song at a time.
let conversionQueue = Promise.resolve();

function convertToMp3(audio, quality, onStatus) {
    const job = conversionQueue.then(async () => {
        onStatus("Loading converter (first time only, about 30 MB)", null);
        const ffmpeg = await getFFmpeg();

        const onProgress = ({ progress }) => onStatus("Converting to MP3", Math.max(0, Math.min(progress, 1)));
        ffmpeg.on("progress", onProgress);
        try {
            onStatus("Converting to MP3", 0);
            await ffmpeg.writeFile("input.audio", audio);
            const code = await ffmpeg.exec([
                "-i", "input.audio", "-vn", "-map_metadata", "-1",
                "-c:a", "libmp3lame", "-b:a", `${quality}k`, "output.mp3"
            ]);
            if (code !== 0) throw new Error("The converter failed on this audio.");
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

/* ---------- cover art and tags ---------- */

// Fetches the cover, crops it to a centred square and returns JPEG bytes (or null).
async function fetchCoverJpeg(url) {
    try {
        const response = await proxiedFetch(url);
        if (!response.ok) return null;
        const bitmap = await createImageBitmap(await response.blob());
        const side = Math.min(bitmap.width, bitmap.height);
        const size = Math.min(side, 800);
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = size;
        canvas.getContext("2d").drawImage(
            bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, size, size
        );
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
        return blob ? await blob.arrayBuffer() : null;
    } catch {
        return null;
    }
}

async function writeTags(mp3, song, options, cover, lyrics) {
    const { ID3Writer } = await import(ID3_URL);
    const buffer = mp3.buffer.slice(mp3.byteOffset, mp3.byteOffset + mp3.byteLength);
    const writer = new ID3Writer(buffer);

    if (options.metadata) {
        writer.setFrame("TIT2", song.title || "Unknown title");
        writer.setFrame("TPE1", [song.artist || "Unknown artist"]);
        writer.setFrame("TALB", song.album || song.title || "Unknown album");
        if (/^\d{4}$/.test(song.year || "")) writer.setFrame("TYER", Number(song.year));
        if (cover) writer.setFrame("APIC", { type: 3, data: cover, description: "Album cover" });
    }
    if (lyrics) writer.setFrame("USLT", { description: "", lyrics, language: "eng" });
    writer.addTag();
    return writer.getBlob();
}

/* ---------- public API ---------- */

function safeFileName(title) {
    const name = String(title || "song").replace(/[<>:"/\\|?*\x00-\x1f]/g, "").replace(/\s+/g, " ").trim().replace(/^\.+|\.+$/g, "");
    return (name.slice(0, 150) || "song") + ".mp3";
}

// onStage(message, fraction) - fraction is 0..1 for the whole job, or null when unknown.
export async function buildMp3(song, options, onStage) {
    onStage("Downloading audio", 0);
    const raw = await downloadAudio(song.videoId, (f) => onStage("Downloading audio", f * 0.5));

    const mp3 = await convertToMp3(raw, options.quality, (message, f) =>
        onStage(message, f == null ? null : 0.5 + f * 0.4));

    onStage("Adding song information", 0.92);
    const cover = options.metadata && song.coverUrl ? await fetchCoverJpeg(song.coverUrl) : null;

    let lyrics = null;
    if (options.lyrics) {
        try { lyrics = song.lyrics !== undefined ? song.lyrics : await fetchLyrics(song); } catch { lyrics = null; }
    }

    const blob = await writeTags(mp3, song, options, cover, lyrics);
    return { blob, filename: safeFileName(song.title) };
}
