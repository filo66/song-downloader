#=========================== imports ======================

import os
import re
import shutil
import tempfile
import threading
import time
import traceback
import uuid
from collections import defaultdict, deque
from concurrent.futures import ThreadPoolExecutor
from functools import wraps
from io import BytesIO
from urllib.parse import parse_qs, urlparse

import imageio_ffmpeg
import requests
import yt_dlp
from bs4 import BeautifulSoup
from flask import Flask, request, send_from_directory, jsonify, send_file, url_for
from mutagen.id3 import ID3, TIT2, TPE1, TALB, TDRC, APIC, USLT
from mutagen.mp3 import MP3
from PIL import Image, ImageOps


#=========================== settings ======================
# All of these can be changed with environment variables, no code edits needed.

BASE_DIR = os.path.dirname(os.path.abspath(__file__))

HOST = os.environ.get("HOST", "127.0.0.1")
PORT = int(os.environ.get("PORT", "5000"))

# Websites allowed to call this API from another domain, comma separated.
# Example: ALLOWED_ORIGINS=https://my-app.pages.dev
# Leave empty if the frontend is served by this same Flask app.
ALLOWED_ORIGINS = [
    o.strip().rstrip("/")
    for o in os.environ.get("ALLOWED_ORIGINS", "").split(",")
    if o.strip()
]

# Set BEHIND_CLOUDFLARE=1 when the app is exposed through Cloudflare Tunnel,
# so rate limits use the visitor's real IP instead of the tunnel's IP.
BEHIND_CLOUDFLARE = os.environ.get("BEHIND_CLOUDFLARE", "") == "1"

MAX_PLAYLIST_SONGS = 100          # songs read from one playlist
MAX_ACTIVE_JOBS = int(os.environ.get("MAX_ACTIVE_JOBS", "3"))   # downloads at the same time
JOB_TTL_SECONDS = 20 * 60         # finished files are deleted after this
MAX_COVER_BYTES = 8 * 1024 * 1024

# Optional YouTube authentication.
YTDLP_COOKIES_FILE = os.environ.get("YTDLP_COOKIES_FILE", "").strip()
YTDLP_BROWSER = os.environ.get("YTDLP_BROWSER", "").strip()

YOUTUBE_HOSTS = {"youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be"}
SPOTIFY_HOSTS = {"open.spotify.com"}
COVER_HOST_SUFFIXES = ("scdn.co", "ytimg.com", "ggpht.com", "googleusercontent.com")

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 256 * 1024   # requests are small JSON bodies

JOBS = {}
JOBS_LOCK = threading.Lock()


#=========================== errors ======================

class UserError(Exception):
    """An error whose message is safe and useful to show to the visitor."""


ANSI_RE = re.compile(r"\x1b\[[0-9;]*m")


def error_response(error):
    if isinstance(error, UserError):
        return jsonify({"error": str(error)}), 400
    if isinstance(error, yt_dlp.utils.DownloadError):
        message = ANSI_RE.sub("", str(error)).replace("ERROR: ", "")[:300]
        return jsonify({"error": message}), 502
    if isinstance(error, requests.RequestException):
        return jsonify({"error": "Could not reach the music service. Try again in a moment."}), 502
    traceback.print_exc()
    return jsonify({"error": "Something went wrong on the server."}), 500


#=========================== CORS ======================

@app.after_request
def add_cors_headers(response):
    origin = request.headers.get("Origin", "").rstrip("/")
    if origin and ("*" in ALLOWED_ORIGINS or origin in ALLOWED_ORIGINS):
        response.headers["Access-Control-Allow-Origin"] = "*" if "*" in ALLOWED_ORIGINS else origin
        response.headers["Access-Control-Allow-Headers"] = "Content-Type"
        response.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
        response.headers["Vary"] = "Origin"
    return response


#=========================== rate limiting ======================

_hits = defaultdict(deque)
_hits_lock = threading.Lock()


def client_ip():
    if BEHIND_CLOUDFLARE:
        ip = request.headers.get("CF-Connecting-IP")
        if ip:
            return ip
    return request.remote_addr or "unknown"


def rate_limit(bucket, count, seconds):
    def decorator(view):
        @wraps(view)
        def wrapper(*args, **kwargs):
            now = time.time()
            key = (bucket, client_ip())
            with _hits_lock:
                hits = _hits[key]
                while hits and now - hits[0] > seconds:
                    hits.popleft()
                if len(hits) >= count:
                    return jsonify({"error": "Too many requests. Please wait a moment and try again."}), 429
                hits.append(now)
            return view(*args, **kwargs)
        return wrapper
    return decorator


#=========================== URL checks ======================

def parse_http_url(url):
    try:
        parsed = urlparse(url)
        port = parsed.port
    except ValueError:
        return None
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        return None
    if port not in (None, 80, 443):
        return None
    return parsed


def know_domain(url):
    parsed = parse_http_url(url)
    if not parsed:
        return None
    host = parsed.hostname.lower()
    if host == "music.youtube.com":
        return "music youtube"
    if host in YOUTUBE_HOSTS:
        return "youtube"
    if host in SPOTIFY_HOSTS:
        return "spotify"
    return None


def youtube_video_id(url):
    parsed = parse_http_url(url or "")
    if not parsed or parsed.hostname.lower() not in YOUTUBE_HOSTS:
        return None
    path = parsed.path
    video_id = ""
    if parsed.hostname.lower() == "youtu.be":
        video_id = path.strip("/").split("/")[0]
    elif path == "/watch":
        video_id = (parse_qs(parsed.query).get("v") or [""])[0]
    elif path.startswith(("/shorts/", "/embed/", "/live/")):
        parts = path.split("/")
        video_id = parts[2] if len(parts) > 2 else ""
    return video_id if re.fullmatch(r"[\w-]{11}", video_id) else None


def youtube_watch_url(url):
    video_id = youtube_video_id(url)
    return f"https://www.youtube.com/watch?v={video_id}" if video_id else None


def is_allowed_cover(url):
    parsed = parse_http_url(url or "")
    if not parsed or parsed.scheme != "https":
        return False
    host = parsed.hostname.lower()
    return any(host == s or host.endswith("." + s) for s in COVER_HOST_SUFFIXES)


def is_youtube_playlist(url):
    parsed = parse_http_url(url)
    if not parsed:
        return False
    return parsed.path.startswith("/playlist") or "list" in parse_qs(parsed.query)


#=========================== yt-dlp settings ======================

def youtube_options():
    options = {
        "quiet": True,
        "no_warnings": True,
        "noplaylist": True,
        "cachedir": False,
        "force_ipv4": True,
        "socket_timeout": 30,
        "retries": 10,
        "fragment_retries": 10,
        "extractor_retries": 3,
        "file_access_retries": 3,
    }
    if YTDLP_COOKIES_FILE:
        if os.path.isfile(YTDLP_COOKIES_FILE):
            options["cookiefile"] = YTDLP_COOKIES_FILE
        else:
            print("YTDLP_COOKIES_FILE does not exist:", YTDLP_COOKIES_FILE)
    if YTDLP_BROWSER:
        options["cookiesfrombrowser"] = (YTDLP_BROWSER,)
    return options


#=========================== static pages ======================

@app.route("/")
def home():
    return send_from_directory(BASE_DIR, "index.html")


@app.route("/style.css")
def css():
    return send_from_directory(BASE_DIR, "style.css")


#=========================== spotify ======================

SPOTIFY_HEADERS = {"User-Agent": "Mozilla/5.0"}


def spotify_page(url):
    response = requests.get(url, headers=SPOTIFY_HEADERS, timeout=30)
    response.raise_for_status()
    return response.text


def og_value(soup, name):
    tag = soup.find("meta", property=name)
    return tag.get("content") if tag else None


def spotify_id(url, kind):
    parsed = parse_http_url(url)
    match = re.search(rf"/{kind}/([A-Za-z0-9]+)", parsed.path) if parsed else None
    if not match:
        raise UserError(f"Invalid Spotify {kind} link.")
    return match.group(1)


def spotify_track_data(url):
    track_url = f"https://open.spotify.com/track/{spotify_id(url, 'track')}"
    soup = BeautifulSoup(spotify_page(track_url), "html.parser")
    title = og_value(soup, "og:title")
    description = og_value(soup, "og:description")
    cover_url = og_value(soup, "og:image")

    if not title or not description:
        raise UserError("Spotify did not provide enough song information.")

    parts = [part.strip() for part in description.split(" · ")]
    artist = parts[0] if parts else "Unknown Artist"
    album = parts[1] if len(parts) > 1 else title
    year = ""
    for part in reversed(parts):
        match = re.search(r"\b(19|20)\d{2}\b", part)
        if match:
            year = match.group(0)
            break

    return {"title": title, "artist": artist, "album": album, "year": year, "cover_url": cover_url}


def spotify_playlist(url):
    playlist_url = f"https://open.spotify.com/playlist/{spotify_id(url, 'playlist')}"
    html = spotify_page(playlist_url)
    soup = BeautifulSoup(html, "html.parser")
    playlist_title = og_value(soup, "og:title") or "Your Playlist"

    track_ids = re.findall(r"(?:spotify:track:|/track/)([A-Za-z0-9]{22})", html)
    track_ids = list(dict.fromkeys(track_ids))[:MAX_PLAYLIST_SONGS]
    if not track_ids:
        raise UserError("Could not read playlist songs. Make sure the playlist is public.")

    def read_track(track_id):
        try:
            return spotify_track_data(f"https://open.spotify.com/track/{track_id}")
        except Exception as error:
            print("Could not read Spotify track:", error)
            return None

    with ThreadPoolExecutor(max_workers=6) as executor:
        songs = [song for song in executor.map(read_track, track_ids) if song]

    if not songs:
        raise UserError("Could not extract songs from this playlist.")
    return playlist_title, songs


#=========================== youtube ======================

def youtube_search(query):
    with yt_dlp.YoutubeDL(youtube_options()) as ydl:
        info = ydl.extract_info(f"ytsearch1:{query[:200]}", download=False)
    entries = info.get("entries") or []
    if not entries:
        raise UserError("No matching YouTube video found.")
    entry = entries[0]
    return {"duration": entry.get("duration") or 0, "url": entry["webpage_url"]}


def youtube_video_info(url):
    with yt_dlp.YoutubeDL(youtube_options()) as ydl:
        info = ydl.extract_info(url, download=False)

    title = info.get("track") or info.get("title") or "Unknown Title"
    artist = (
        info.get("artist") or info.get("creator") or info.get("uploader")
        or info.get("channel") or "Unknown Artist"
    )
    artist = re.sub(r"\s*-\s*Topic$", "", artist)
    year = info.get("release_year") or (info.get("upload_date") or "")[:4] or ""

    cover_url = info.get("thumbnail")
    thumbnails = info.get("thumbnails") or []
    if thumbnails:
        best = max(thumbnails, key=lambda t: (t.get("width") or 0) * (t.get("height") or 0))
        cover_url = best.get("url") or cover_url

    return {
        "title": title,
        "artist": artist,
        "album": info.get("album") or title,
        "year": str(year),
        "cover_url": cover_url,
        "video_url": info.get("webpage_url") or url,
        "duration": info.get("duration") or 0,
    }


def youtube_playlist_info(url):
    options = youtube_options()
    options.update({
        "noplaylist": False,
        "extract_flat": "in_playlist",
        "skip_download": True,
        "ignoreerrors": True,
        "playlistend": MAX_PLAYLIST_SONGS,
    })
    with yt_dlp.YoutubeDL(options) as ydl:
        info = ydl.extract_info(url, download=False)

    songs = []
    for entry in (info or {}).get("entries") or []:
        if not entry or not entry.get("id"):
            continue
        songs.append({
            "title": entry.get("title") or "Unknown Title",
            "artist": entry.get("uploader") or entry.get("channel") or "Unknown Artist",
            "album": "",
            "year": "",
            "duration": entry.get("duration") or 0,
            "video_url": f"https://www.youtube.com/watch?v={entry['id']}",
            "cover_url": f"https://i.ytimg.com/vi/{entry['id']}/hqdefault.jpg",
        })

    if not songs:
        raise UserError("No songs were found in this playlist.")
    return {
        "is_playlist": True,
        "playlist_title": info.get("title") or "Your Playlist",
        "songs": songs,
    }


#=========================== lyrics ======================

def get_lyrics(title, artist, duration):
    """Looks up lyrics on LRCLIB and returns plain text (no timestamps)."""
    if not title or not duration:
        return None

    songs = []
    for params in (
        {"track_name": title, "artist_name": artist},
        {"track_name": title},
    ):
        response = requests.get(
            "https://lrclib.net/api/search",
            params=params,
            headers={"User-Agent": "MySongDownloader/1.0"},
            timeout=20,
        )
        response.raise_for_status()
        songs = response.json()
        if any(s.get("duration") is not None and abs(s["duration"] - duration) <= 2 for s in songs):
            break

    matches = [
        s for s in songs
        if s.get("duration") is not None and abs(s["duration"] - duration) <= 2
    ]
    if not matches:
        return None

    best = min(matches, key=lambda s: abs(s["duration"] - duration))
    text = best.get("plainLyrics")
    if not text and best.get("syncedLyrics"):
        text = re.sub(r"^\[[^\]]*\]\s*", "", best["syncedLyrics"], flags=re.MULTILINE)
    return text or None


#=========================== jobs ======================

def update_job(job_id, **fields):
    with JOBS_LOCK:
        job = JOBS.get(job_id)
        if job:
            job.update(fields)


def progress_hook(data, job_id):
    if data["status"] == "downloading":
        total = data.get("total_bytes") or data.get("total_bytes_estimate")
        if total:
            percent = int(data.get("downloaded_bytes", 0) / total * 85)
            update_job(job_id, progress=min(percent, 85), message="Downloading audio")
    elif data["status"] == "finished":
        update_job(job_id, progress=88, message="Converting audio")


def cleanup_loop():
    while True:
        time.sleep(60)
        now = time.time()
        expired = []
        with JOBS_LOCK:
            for job_id, job in list(JOBS.items()):
                if now - job["created"] > JOB_TTL_SECONDS:
                    expired.append(JOBS.pop(job_id))
        for job in expired:
            if job.get("folder"):
                shutil.rmtree(job["folder"], ignore_errors=True)
        with _hits_lock:
            for key in [k for k, v in _hits.items() if not v or now - v[-1] > 3600]:
                del _hits[key]


threading.Thread(target=cleanup_loop, daemon=True).start()


#=========================== downloading ======================

def safe_song_filename(title):
    name = str(title or "song").strip()
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "", name)
    name = re.sub(r"\s+", " ", name).strip(" .")
    return name[:150] or "song"


def clean_song(data):
    """Keeps only the fields we expect from the browser, with safe values."""
    def text(key, limit=300):
        return str(data.get(key) or "")[:limit]

    try:
        duration = max(0, int(float(data.get("duration") or 0)))
    except (TypeError, ValueError):
        duration = 0

    cover_url = data.get("cover_url")
    return {
        "title": text("title"),
        "artist": text("artist"),
        "album": text("album"),
        "year": text("year", 10),
        "duration": duration,
        "cover_url": cover_url if is_allowed_cover(cover_url) else "",
        "video_url": youtube_watch_url(data.get("video_url")) or "",
    }


def download_audio(job_id, video_url, output_template, filename, quality):
    last_error = None
    for attempt, selected_format in enumerate(["bestaudio/best", "best"], start=1):
        options = youtube_options()
        options.update({
            "format": selected_format,
            "ffmpeg_location": imageio_ffmpeg.get_ffmpeg_exe(),
            "outtmpl": output_template,
            "overwrites": True,
            "progress_hooks": [lambda data: progress_hook(data, job_id)],
            "postprocessors": [{
                "key": "FFmpegExtractAudio",
                "preferredcodec": "mp3",
                "preferredquality": quality,
            }],
        })
        try:
            with yt_dlp.YoutubeDL(options) as ydl:
                ydl.download([video_url])
            file_path = os.path.join(os.path.dirname(output_template), filename + ".mp3")
            if os.path.exists(file_path):
                return file_path
            raise RuntimeError("MP3 conversion did not create an output file.")
        except Exception as error:
            last_error = error
            print(f"Download attempt {attempt} failed: {error}")
            time.sleep(1)

    raise UserError(
        "YouTube could not provide downloadable audio. Update yt-dlp, and if YouTube "
        "asks you to sign in, set YTDLP_COOKIES_FILE. "
        f"Details: {ANSI_RE.sub('', str(last_error))[:200]}"
    )


def fetch_cover_jpeg(url):
    response = requests.get(
        url, headers={"User-Agent": "Mozilla/5.0"}, timeout=20,
        stream=True, allow_redirects=False,
    )
    response.raise_for_status()
    raw = response.raw.read(MAX_COVER_BYTES + 1, decode_content=True)
    if len(raw) > MAX_COVER_BYTES:
        raise ValueError("Cover image is too large.")
    image = ImageOps.exif_transpose(Image.open(BytesIO(raw))).convert("RGB")
    output = BytesIO()
    image.save(output, format="JPEG", quality=92)
    return output.getvalue()


def download_song(job_id, song, options, job_folder):
    filename = safe_song_filename(song["title"])
    quality = str(options["quality"])
    output_template = os.path.join(job_folder, filename + ".%(ext)s")

    file_path = download_audio(job_id, song["video_url"], output_template, filename, quality)
    update_job(job_id, progress=90, message="Adding song information")

    audio = MP3(file_path, ID3=ID3)
    if audio.tags is None:
        audio.add_tags()

    if options["metadata"]:
        for frame in ("TIT2", "TPE1", "TALB", "TDRC", "APIC"):
            audio.tags.delall(frame)
        audio.tags.add(TIT2(encoding=3, text=song["title"] or "Unknown Title"))
        audio.tags.add(TPE1(encoding=3, text=song["artist"] or "Unknown Artist"))
        audio.tags.add(TALB(encoding=3, text=song["album"] or song["title"] or "Unknown Album"))
        if song["year"]:
            audio.tags.add(TDRC(encoding=3, text=song["year"]))

        if song["cover_url"]:
            update_job(job_id, progress=93, message="Adding album artwork")
            try:
                audio.tags.add(APIC(
                    encoding=3, mime="image/jpeg", type=3,
                    desc="Album Cover", data=fetch_cover_jpeg(song["cover_url"]),
                ))
            except Exception as error:
                print("Could not add album artwork:", error)

    if options["lyrics"]:
        update_job(job_id, progress=96, message="Adding lyrics")
        try:
            lyrics_text = get_lyrics(song["title"], song["artist"], song["duration"])
            if lyrics_text:
                audio.tags.delall("USLT")
                audio.tags.add(USLT(encoding=3, text=lyrics_text))
        except Exception as error:
            print("Could not add lyrics:", error)

    audio.save(v2_version=3)
    return file_path, filename + ".mp3"


#=========================== routes ======================

@app.route("/song-info", methods=["POST"])
@rate_limit("info", 20, 60)
def song_info():
    try:
        data = request.get_json(silent=True) or {}
        url = str(data.get("url") or "").strip()[:500]
        domain = know_domain(url)
        if not domain:
            raise UserError("Please enter a Spotify, YouTube, or YouTube Music link.")

        if domain == "spotify":
            parsed_path = urlparse(url).path
            if "/playlist/" in parsed_path:
                title, songs = spotify_playlist(url)
                return jsonify({
                    "is_playlist": True,
                    "playlist_title": title,
                    "songs": [{**song, "video_url": None, "duration": 0} for song in songs],
                })
            if "/track/" in parsed_path:
                return jsonify({**spotify_track_data(url), "video_url": None, "duration": 0})
            raise UserError("Only Spotify song and playlist links are supported.")

        if is_youtube_playlist(url):
            return jsonify(youtube_playlist_info(url))

        watch_url = youtube_watch_url(url)
        if not watch_url:
            raise UserError("This does not look like a YouTube video link.")
        return jsonify(youtube_video_info(watch_url))
    except Exception as error:
        return error_response(error)


@app.route("/song-details", methods=["POST"])
@rate_limit("details", 120, 60)
def song_details():
    try:
        data = request.get_json(silent=True) or {}
        song = clean_song(data.get("song") or {})

        if not song["video_url"]:
            query = f"{song['title']} {song['artist']}".strip()
            if not query:
                raise UserError("Song has no title to search for.")
            match = youtube_search(query)
            song["video_url"] = youtube_watch_url(match["url"]) or ""
            song["duration"] = match["duration"]

        song["details_warning"] = None
        needs_video_info = (
            not song["cover_url"] or not song["duration"]
            or not song["artist"] or song["artist"] == "Unknown Artist"
        )
        if needs_video_info and song["video_url"]:
            try:
                info = youtube_video_info(song["video_url"])
                song["cover_url"] = song["cover_url"] or (info["cover_url"] if is_allowed_cover(info["cover_url"]) else "")
                song["duration"] = song["duration"] or info["duration"]
                if not song["artist"] or song["artist"] == "Unknown Artist":
                    song["artist"] = info["artist"]
                song["album"] = song["album"] or info["album"]
                song["year"] = song["year"] or info["year"]
            except Exception as error:
                song["details_warning"] = ANSI_RE.sub("", str(error))[:200]

        song["lyrics_found"] = False
        if data.get("lyrics", True):
            try:
                song["lyrics_found"] = bool(get_lyrics(song["title"], song["artist"], song["duration"]))
            except Exception:
                pass
        return jsonify(song)
    except Exception as error:
        return error_response(error)


@app.route("/download", methods=["POST"])
@rate_limit("download", 15, 600)
def download():
    try:
        data = request.get_json(silent=True) or {}
        song = clean_song(data)
        if not song["video_url"]:
            raise UserError("This song does not have a valid YouTube link.")

        quality = str(data.get("quality", "192"))
        options = {
            "metadata": bool(data.get("metadata", True)),
            "lyrics": bool(data.get("lyrics", True)),
            "quality": quality if quality in ("128", "192", "256", "320") else "192",
        }

        job_id = str(uuid.uuid4())
        job_folder = tempfile.mkdtemp(prefix="song_downloader_")

        with JOBS_LOCK:
            active = sum(1 for job in JOBS.values() if job["status"] == "processing")
            if active >= MAX_ACTIVE_JOBS:
                shutil.rmtree(job_folder, ignore_errors=True)
                return jsonify({"error": "The server is busy with other downloads. Try again in a minute."}), 429
            JOBS[job_id] = {
                "progress": 0, "message": "Starting", "status": "processing",
                "file_path": None, "filename": None, "error": None,
                "folder": job_folder, "created": time.time(),
            }

        def worker():
            try:
                file_path, filename = download_song(job_id, song, options, job_folder)
                update_job(job_id, file_path=file_path, filename=filename,
                           progress=100, message="Ready", status="ready")
            except Exception as error:
                if not isinstance(error, UserError):
                    traceback.print_exc()
                message = str(error) if isinstance(error, UserError) else "Download failed."
                update_job(job_id, status="error", error=message)

        threading.Thread(target=worker, daemon=True).start()
        return jsonify({"job_id": job_id})
    except Exception as error:
        return error_response(error)


@app.route("/download-status/<job_id>")
def download_status(job_id):
    with JOBS_LOCK:
        job = JOBS.get(job_id)
        if not job:
            return jsonify({"error": "Download job not found."}), 404
        result = {
            "status": job["status"],
            "progress": job["progress"],
            "message": job["message"],
            "error": job["error"],
        }
        if job["status"] == "ready":
            result["download_url"] = url_for("download_file", job_id=job_id)
            result["filename"] = job["filename"]
    return jsonify(result)


@app.route("/files/<job_id>")
def download_file(job_id):
    with JOBS_LOCK:
        job = JOBS.get(job_id)
        if not job or job["status"] != "ready":
            return jsonify({"error": "File is not ready."}), 404
        file_path = job["file_path"]
        filename = job["filename"]

    return send_file(
        file_path,
        mimetype="audio/mpeg",
        as_attachment=True,
        download_name=filename,
        conditional=True,
    )


if __name__ == "__main__":
    # debug stays OFF: Flask's debugger allows running code on the server.
    app.run(host=HOST, port=PORT, debug=False, threaded=True)
