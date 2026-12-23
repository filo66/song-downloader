import { loadLink, resolveSong, UserError } from "./sources.js";
import { buildMp3 } from "./audio.js";
import { wait } from "./net.js";

window.__appReady = true;

const $ = (id) => document.getElementById(id);
$("status").textContent = "";
const PLACEHOLDER = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 48 48'%3E%3Ctext x='24' y='33' text-anchor='middle' font-size='26' fill='%23888'%3E%E2%99%AA%3C/text%3E%3C/svg%3E";

let songs = [];
let batchRunning = false;

/* ---------- helpers ---------- */

function formatDuration(value) {
    const seconds = Number(value) || 0;
    return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
}

function setStatus(message, isError = false) {
    const status = $("status");
    status.textContent = message;
    status.classList.toggle("error", isError);
}

function friendlyError(error) {
    if (error instanceof UserError) return error.message;
    const message = String(error?.message || error || "").slice(0, 200);
    return message ? `Something went wrong: ${message}` : "Something went wrong.";
}

function readOptions() {
    return {
        quality: document.querySelector('input[name="quality"]:checked').value,
        metadata: $("opt-metadata").checked,
        lyrics: $("opt-lyrics").checked
    };
}

/* ---------- search ---------- */

$("paste-button").addEventListener("click", async () => {
    try {
        const text = await navigator.clipboard.readText();
        if (text) $("url").value = text.trim();
        $("url").focus();
    } catch {
        $("url").focus();
        setStatus("The browser blocked clipboard access. Paste the link into the box instead.");
    }
});

$("song-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const url = $("url").value.trim();
    if (!url) {
        setStatus("Paste a Spotify, YouTube or YouTube Music link first.", true);
        return;
    }

    const button = $("get-button");
    const options = readOptions();
    button.disabled = true;
    button.textContent = "Finding songs…";
    $("disc").classList.add("busy");
    setStatus("");

    try {
        const result = await loadLink(url);
        songs = result.songs.map((song) => ({
            ...song,
            options,
            state: song.videoId ? "ready" : "searching",
            message: "",
            el: null
        }));
        showResults(result.isPlaylist ? result.title : "");
        loadDetailsQueue();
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
    $("home-page").hidden = false;
    window.scrollTo(0, 0);
});

/* ---------- results ---------- */

function showResults(playlistTitle) {
    $("home-page").hidden = true;
    $("results-page").hidden = false;
    $("playlist-title").textContent = playlistTitle || (songs.length === 1 ? "Your song" : "Your songs");
    renderSongs();
    window.scrollTo(0, 0);
}

function renderSongs() {
    const list = $("songs-list");
    list.replaceChildren();

    songs.forEach((song, index) => {
        const row = document.createElement("li");
        row.className = "track";

        const number = document.createElement("span");
        number.className = "track-no";
        number.textContent = index + 1;

        const cover = document.createElement("img");
        cover.className = "track-cover";
        cover.alt = "";
        cover.loading = "lazy";
        cover.referrerPolicy = "no-referrer";
        cover.onerror = () => { cover.onerror = null; cover.src = PLACEHOLDER; };

        const info = document.createElement("div");
        info.className = "track-info";
        const title = document.createElement("h3");
        const meta = document.createElement("p");
        meta.className = "track-meta";
        const state = document.createElement("p");
        state.className = "track-state";
        info.append(title, meta, state);

        const button = document.createElement("button");
        button.type = "button";
        button.className = "track-action";
        button.addEventListener("click", () => downloadSong(index));

        const progress = document.createElement("div");
        progress.className = "track-progress";
        const fill = document.createElement("span");
        progress.append(fill);

        row.append(number, cover, info, button, progress);
        list.append(row);

        song.el = { row, cover, title, meta, state, button, fill };
        updateRow(song);
    });
}

function updateRow(song) {
    const { el } = song;
    el.title.textContent = song.title || "Loading…";

    const detail = [song.album, song.year].filter(Boolean).join(", ");
    el.meta.textContent = song.artist && detail && detail !== song.title ? `${song.artist} — ${detail}` : (song.artist || "");

    // Images can be shown from other sites without the proxy; the download step fetches its own copy.
    const coverSrc = song.coverUrl || PLACEHOLDER;
    if (el.cover.getAttribute("src") !== coverSrc) el.cover.src = coverSrc;

    let stateText = "";
    let buttonText = "Download MP3";
    let disabled = false;

    switch (song.state) {
        case "searching":
            stateText = "Finding audio…";
            buttonText = "Please wait";
            disabled = true;
            break;
        case "ready": {
            const lyrics = !song.options.lyrics ? ""
                : song.lyrics === undefined ? "Checking lyrics…"
                : song.lyrics ? "Lyrics found" : "No lyrics found";
            stateText = [song.duration ? formatDuration(song.duration) : "", lyrics].filter(Boolean).join(", ");
            break;
        }
        case "downloading":
            stateText = song.message || "Starting…";
            buttonText = "Working…";
            disabled = true;
            break;
        case "done":
            stateText = "Saved to your device";
            buttonText = "Download again";
            break;
        case "error":
            stateText = song.message || "Download failed.";
            buttonText = song.videoId ? "Try again" : "Unavailable";
            disabled = !song.videoId;
            break;
    }

    el.row.dataset.state = song.state;
    el.state.textContent = stateText;
    el.button.textContent = buttonText;
    el.button.disabled = disabled;
}

function updateResultsSummary() {
    const ready = songs.filter((s) => s.state === "ready" || s.state === "done").length;
    const searching = songs.filter((s) => s.state === "searching").length;
    const count = `${songs.length} song${songs.length === 1 ? "" : "s"}`;
    $("results-description").textContent = searching
        ? `${count}, ${ready} ready, ${searching} still searching`
        : `${count}, ${ready} ready to download`;

    const downloadable = songs.filter((s) => s.state === "ready").length;
    $("batch-bar").hidden = songs.length <= 1;
    $("download-all-button").disabled = batchRunning || downloadable === 0;
    $("download-all-button").textContent = batchRunning
        ? "Downloading…"
        : (downloadable ? `Download all (${downloadable})` : "Download all");
}

/* ---------- song details ---------- */

async function loadDetailsQueue() {
    updateResultsSummary();
    let next = 0;
    const workers = Array.from({ length: Math.min(3, songs.length) }, async () => {
        while (next < songs.length) {
            const song = songs[next++];
            try {
                await resolveSong(song, song.options);
                song.state = song.videoId ? "ready" : "error";
                song.message = song.videoId ? "" : "No audio found for this song.";
            } catch (error) {
                song.state = "error";
                song.message = friendlyError(error);
            }
            updateRow(song);
            updateResultsSummary();
            await wait(150);
        }
    });
    await Promise.all(workers);
}

/* ---------- downloading ---------- */

function saveBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
}

async function downloadSong(index) {
    const song = songs[index];
    if (!song || song.state === "downloading" || song.state === "searching") return;

    song.state = "downloading";
    song.message = "Starting…";
    song.el.fill.style.width = "0%";
    updateRow(song);
    updateResultsSummary();

    try {
        const { blob, filename } = await buildMp3(song, song.options, (message, fraction) => {
            const percent = fraction == null ? null : Math.round(fraction * 100);
            song.message = percent == null ? message : `${message} ${percent}%`;
            if (percent != null) song.el.fill.style.width = `${percent}%`;
            updateRow(song);
        });
        saveBlob(blob, filename);
        song.el.fill.style.width = "100%";
        song.state = "done";
    } catch (error) {
        song.state = "error";
        song.message = friendlyError(error);
        song.el.fill.style.width = "0%";
    }
    updateRow(song);
    updateResultsSummary();
}

$("download-all-button").addEventListener("click", async () => {
    if (batchRunning) return;
    batchRunning = true;
    updateResultsSummary();
    try {
        for (let i = 0; i < songs.length; i++) {
            if (songs[i].state !== "ready") continue;
            await downloadSong(i);
            await wait(900);
        }
    } finally {
        batchRunning = false;
        updateResultsSummary();
    }
});
