
#                                            +
#                                     كون معايا يا رب

#=========================== library importation ======================

from flask import Flask, request, send_from_directory, jsonify, send_file, url_for
from bs4 import BeautifulSoup
import requests
import yt_dlp
import os
import tempfile
import threading
import uuid
import time
import imageio_ffmpeg
import re
from io import BytesIO
from PIL import Image, ImageOps
from werkzeug.utils import secure_filename
from mutagen.id3 import ID3, TIT2, TPE1, TALB, TDRC, APIC, USLT
from mutagen.mp3 import MP3


#=================== flask ======================

app = Flask(__name__)


@app.after_request
def add_cors_headers(response):
    response.headers["Access-Control-Allow-Origin"] = "*"
    response.headers["Access-Control-Allow-Headers"] = "Content-Type"
    response.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
    return response


JOBS = {}
JOBS_LOCK = threading.Lock()


# Optional YouTube authentication.
YTDLP_COOKIES_FILE = os.environ.get("YTDLP_COOKIES_FILE", "").strip()
YTDLP_BROWSER = os.environ.get("YTDLP_BROWSER", "").strip()


#=================== common yt-dlp settings ======================

def youtube_options():
    options = {
        "quiet": True,
        "no_warnings": True,
        "noplaylist": False,
        "cachedir": False,
        "force_ipv4": True,
        "socket_timeout": 30,
        "retries": 10,
        "fragment_retries": 10,
        "extractor_retries": 3,
        "file_access_retries": 3
    }

    if YTDLP_COOKIES_FILE:
        if os.path.isfile(YTDLP_COOKIES_FILE):
            options["cookiefile"] = YTDLP_COOKIES_FILE
        else:
            print("YTDLP_COOKIES_FILE does not exist:", YTDLP_COOKIES_FILE)

    if YTDLP_BROWSER:
        options["cookiesfrombrowser"] = (YTDLP_BROWSER,)

    return options


@app.route("/")
def home():
    return send_from_directory(".", "index.html")


@app.route("/style.css")
def css():
    return send_from_directory(".", "style.css")


#==================== know the domain ================================

def know_domain(url: str):
    if "music.youtube" in url:
        return "music youtube"
    elif "youtube" in url or "youtu.be" in url:
        return "youtube"
    elif "spotify" in url:
        return "spotify"
    return None


#========================== spotify ===========================

SPOTIFY_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
    "Connection": "keep-alive"
}


def spotify_request(url):
    last_error = None

    for attempt in range(1, 4):
        try:
            response = requests.get(
                url,
                headers=SPOTIFY_HEADERS,
                timeout=(15, 30)
            )
            response.raise_for_status()
            return response

        except requests.RequestException as e:
            last_error = e
            print(f"Spotify request attempt {attempt}/3 failed: {e}")

            if attempt < 3:
                time.sleep(attempt * 2)

    raise Exception(
        f"Could not connect to Spotify after 3 attempts: {last_error}"
    )


def spotify(url: str, metadata: str):
    response = spotify_request(url)

    soup = BeautifulSoup(response.text, "html.parser")
    title = soup.find("meta", property="og:title")
    description = soup.find("meta", property="og:description")
    cover = soup.find("meta", property="og:image")

    if metadata == "1":
        return [
            title.get("content") if title else None,
            description.get("content") if description else None,
            cover.get("content") if cover else None
        ]

    return title.get("content") if title else None


def spotify_track_data(url):
    sp = spotify(url, "1")

    if not sp or len(sp) < 2:
        raise Exception("Could not get Spotify song information.")

    title = sp[0] if len(sp) > 0 else None
    description = sp[1] if len(sp) > 1 else None
    cover_url = sp[2] if len(sp) > 2 else None

    if not title or not description:
        raise Exception("Spotify did not provide enough song information.")

    parts = [part.strip() for part in description.split(" · ")]

    artist = parts[0] if len(parts) > 0 else "Unknown Artist"
    album = parts[1] if len(parts) > 1 else title
    year = "Unknown"

    for part in reversed(parts):
        match = re.search(r"\b(19|20)\d{2}\b", part)
        if match:
            year = match.group(0)
            break

    return {
        "title": title,
        "artist": artist,
        "album": album,
        "year": year,
        "cover_url": cover_url
    }


#====================== spotify playlist ==========================

def spotify_playlist(url):
    match = re.search(r"/playlist/([A-Za-z0-9]+)", url)

    if not match:
        raise Exception("Invalid Spotify playlist link.")

    playlist_id = match.group(1)

    # Use the normal Spotify playlist page (NOT embed).
    playlist_url = f"https://open.spotify.com/playlist/{playlist_id}"

    response = spotify_request(playlist_url)

    # Read the normal Spotify HTML.
    html = response.text

    # Normalize escaped characters sometimes found in Spotify HTML.
    html = (
        html.replace("\\u003a", ":")
            .replace("\\u002F", "/")
            .replace("\\u002f", "/")
            .replace("\\/", "/")
            .replace("&amp;", "&")
    )

    # Extract track IDs from Spotify page HTML.
    patterns = [
        r"spotify:track:([A-Za-z0-9]{22})",
        r"/track/([A-Za-z0-9]{22})",
        r'"uri"\s*:\s*"spotify:track:([A-Za-z0-9]{22})"',
        r"track%3A([A-Za-z0-9]{22})",
        r"track\\u003a([A-Za-z0-9]{22})"
    ]

    track_ids = []

    for pattern in patterns:
        track_ids.extend(
            re.findall(pattern, html, re.IGNORECASE)
        )

    # Remove duplicates and preserve the original order.
    track_ids = list(dict.fromkeys(track_ids))

    print("Spotify playlist track IDs found:", len(track_ids))

    if not track_ids:
        print("Spotify playlist HTML did not contain track IDs.")
        print("Response length:", len(response.text))

        raise Exception(
            "Could not find songs in this Spotify playlist."
        )

    from concurrent.futures import ThreadPoolExecutor

    def read_track(track_id):
        track_url = f"https://open.spotify.com/track/{track_id}"

        try:
            return spotify_track_data(track_url)

        except Exception as e:
            print(f"Could not read Spotify track {track_id}: {e}")
            return None

    # Read songs using the same Open Graph scraping method.
    with ThreadPoolExecutor(max_workers=3) as executor:
        songs = [
            song for song in executor.map(read_track, track_ids)
            if song
        ]

    if not songs:
        raise Exception("Could not extract songs from this playlist.")

    print(
        f"Successfully extracted {len(songs)} Spotify tracks from playlist."
    )

    return songs


#====================== youtube search ==========================

def youtube_search(title: str):
    options = youtube_options()

    with yt_dlp.YoutubeDL(options) as ydl:
        info = ydl.extract_info(f"ytsearch1:{title}", download=False)
        entries = info.get("entries") or []

        if not entries:
            raise Exception("No matching YouTube video found.")

        song = entries[0]

        return {
            "duration": song.get("duration") or 0,
            "url": song["webpage_url"]
        }


#====================== youtube video information ==========================

def youtube_video_info(url):
    options = youtube_options()

    with yt_dlp.YoutubeDL(options) as ydl:
        info = ydl.extract_info(url, download=False)

    title = info.get("track") or info.get("title") or "Unknown Title"

    artist = (
        info.get("artist") or info.get("creator") or info.get("uploader")
        or info.get("channel") or "Unknown Artist"
    )

    artist = re.sub(r"\s*-\s*Topic$", "", artist)
    album = info.get("album") or title

    year = (
        info.get("release_year")
        or (info.get("upload_date") or "")[:4]
        or "Unknown"
    )

    thumbnails = info.get("thumbnails") or []
    cover_url = None

    if thumbnails:
        best_thumbnail = max(
            thumbnails,
            key=lambda item: (
                (item.get("width") or 0) * (item.get("height") or 0)
            )
        )
        cover_url = best_thumbnail.get("url")

    if not cover_url:
        cover_url = info.get("thumbnail")

    return {
        "title": title,
        "artist": artist,
        "album": album,
        "year": str(year),
        "cover_url": cover_url,
        "video_url": info.get("webpage_url") or url,
        "duration": info.get("duration") or 0
    }


#============================ get lyrics ====================

def get_lyrics(title: str, artist: str, duration: int):
    # Search by title only. Artist names can differ between Spotify and LRCLIB;
    # duration is used below to select the correct version of the song.

    response = requests.get(
        "https://lrclib.net/api/search",
        params={"track_name": title},
        headers={"User-Agent": "MySongDownloader/1.0"},
        timeout=20
    )

    response.raise_for_status()
    songs = response.json()

    matches = [
        song for song in songs
        if song.get("duration") is not None
        and abs(song["duration"] - duration) <= 2
    ]

    if not matches:
        return None

    song = min(matches, key=lambda x: abs(x["duration"] - duration))

    return song.get("syncedLyrics") or song.get("plainLyrics")


#============================= download audio ========================

def download_audio(job_id, song, output_template, filename, quality):
    formats = ["bestaudio/best", "best"]
    last_error = None

    for attempt, selected_format in enumerate(formats, start=1):
        ydl_options = youtube_options()

        ydl_options.update({
            "format": selected_format,
            "ffmpeg_location": imageio_ffmpeg.get_ffmpeg_exe(),
            "outtmpl": output_template,
            "overwrites": True,
            "progress_hooks": [
                lambda data: progress_hook(data, job_id)
            ],
            "postprocessors": [{
                "key": "FFmpegExtractAudio",
                "preferredcodec": "mp3",
                "preferredquality": quality
            }]
        })

        try:
            with yt_dlp.YoutubeDL(ydl_options) as ydl:
                ydl.download([song["video_url"]])

            file_path = os.path.join(
                os.path.dirname(output_template),
                filename + ".mp3"
            )

            if os.path.exists(file_path):
                return file_path

            raise Exception("MP3 conversion did not create an output file.")

        except Exception as e:
            last_error = e
            print(f"Download attempt {attempt} failed: {e}")

            if attempt < len(formats):
                time.sleep(1)

    raise Exception(
        "YouTube could not provide downloadable audio. "
        "Update yt-dlp and, if YouTube asks you to sign in, configure a "
        "private cookies.txt file using YTDLP_COOKIES_FILE. "
        f"Details: {last_error}"
    )


def progress_hook(data, job_id):
    if data["status"] == "downloading":
        total = data.get("total_bytes") or data.get("total_bytes_estimate")
        downloaded = data.get("downloaded_bytes", 0)

        if total:
            percent = int(downloaded / total * 85)

            with JOBS_LOCK:
                if job_id in JOBS:
                    JOBS[job_id]["progress"] = min(percent, 85)
                    JOBS[job_id]["message"] = "Downloading audio..."

    elif data["status"] == "finished":
        with JOBS_LOCK:
            if job_id in JOBS:
                JOBS[job_id]["progress"] = 88
                JOBS[job_id]["message"] = "Converting audio..."


#============================= combine download ========================

def safe_song_filename(title):
    name = str(title or "song").strip()
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "", name)
    name = re.sub(r"\s+", " ", name).strip(" .")

    return name[:180] or "song"


def download_song(job_id, song, options):
    job_folder = tempfile.mkdtemp(prefix="song_downloader_")

    filename = safe_song_filename(song.get("title") or "song")

    quality = str(options.get("quality", "192"))

    if quality not in ["128", "192", "256", "320"]:
        quality = "192"

    output_template = os.path.join(
        job_folder,
        filename + ".%(ext)s"
    )

    file_path = download_audio(
        job_id,
        song,
        output_template,
        filename,
        quality
    )

    with JOBS_LOCK:
        JOBS[job_id]["progress"] = 90
        JOBS[job_id]["message"] = "Adding song information..."

    audio = MP3(file_path, ID3=ID3)

    metadata_enabled = options.get("metadata", True)
    lyrics_enabled = options.get("lyrics", True)

    if metadata_enabled or lyrics_enabled:
        if audio.tags is None:
            audio.add_tags()

    if metadata_enabled:
        audio.tags.delall("TIT2")
        audio.tags.delall("TPE1")
        audio.tags.delall("TALB")
        audio.tags.delall("TDRC")
        audio.tags.delall("APIC")

        audio.tags.add(
            TIT2(
                encoding=3,
                text=song.get("title") or "Unknown Title"
            )
        )

        audio.tags.add(
            TPE1(
                encoding=3,
                text=song.get("artist") or "Unknown Artist"
            )
        )

        audio.tags.add(
            TALB(
                encoding=3,
                text=song.get("album") or song.get("title") or "Unknown Album"
            )
        )

        audio.tags.add(
            TDRC(
                encoding=3,
                text=str(song.get("year") or "Unknown")
            )
        )

        if song.get("cover_url"):
            try:
                with JOBS_LOCK:
                    JOBS[job_id]["progress"] = 93
                    JOBS[job_id]["message"] = "Adding album artwork..."

                cover_response = requests.get(
                    song["cover_url"],
                    headers={"User-Agent": "Mozilla/5.0"},
                    timeout=30
                )

                cover_response.raise_for_status()

                image = Image.open(BytesIO(cover_response.content))
                image = ImageOps.exif_transpose(image).convert("RGB")

                image_bytes = BytesIO()
                image.save(image_bytes, format="JPEG", quality=95)

                audio.tags.add(
                    APIC(
                        encoding=3,
                        mime="image/jpeg",
                        type=3,
                        desc="Album Cover",
                        data=image_bytes.getvalue()
                    )
                )

            except Exception as e:
                print("Could not add album artwork:", e)

    if lyrics_enabled:
        with JOBS_LOCK:
            JOBS[job_id]["progress"] = 96
            JOBS[job_id]["message"] = "Adding lyrics..."

        try:
            lyrics_text = get_lyrics(
                song.get("title", ""),
                song.get("artist", ""),
                int(song.get("duration") or 0)
            )

            if lyrics_text:
                if audio.tags is None:
                    audio.add_tags()

                audio.tags.delall("USLT")
                audio.tags.add(
                    USLT(encoding=3, text=lyrics_text)
                )

        except Exception as e:
            print("Could not add lyrics:", e)

    if audio.tags is not None:
        audio.save(v2_version=3)

    return file_path, filename + ".mp3"


#======================= progressive song information =========================

def youtube_playlist_info(url):
    options = youtube_options()

    options.update({
        "extract_flat": "in_playlist",
        "skip_download": True,
        "ignoreerrors": True,
        "noplaylist": False
    })

    with yt_dlp.YoutubeDL(options) as ydl:
        info = ydl.extract_info(url, download=False)

    songs = []

    for entry in info.get("entries") or []:
        if not entry:
            continue

        video_id = entry.get("id")

        video_url = (
            f"https://www.youtube.com/watch?v={video_id}"
            if video_id else (entry.get("webpage_url") or entry.get("url"))
        )

        songs.append({
            "title": entry.get("title") or "Loading song information...",
            "artist": entry.get("uploader") or entry.get("channel") or "Unknown Artist",
            "album": "",
            "year": "",
            "duration": entry.get("duration") or 0,
            "video_url": video_url,
            "cover_url": entry.get("thumbnail"),
            "lyrics_found": None,
            "details_ready": False
        })

    if not songs:
        raise Exception("No songs were found in this playlist.")

    return {
        "is_playlist": True,
        "playlist_title": info.get("title") or info.get("playlist_title") or "Your Playlist",
        "songs": songs
    }


@app.route("/song-info", methods=["POST"])
def song_info():
    try:
        data = request.get_json() or {}

        url = (data.get("url") or "").strip()
        domain = know_domain(url)

        if not url or not domain:
            return jsonify({
                "error": "Please enter a Spotify, YouTube, or YouTube Music link."
            }), 400

        if domain in ["youtube", "music youtube"] and (
            "list=" in url or "/playlist" in url
        ):
            return jsonify(youtube_playlist_info(url))

        if domain == "spotify" and "/playlist/" in url:
            songs = spotify_playlist(url)

            try:
                playlist_title = spotify(url, "0") or "Your Playlist"
            except Exception:
                playlist_title = "Your Playlist"

            return jsonify({
                "is_playlist": True,
                "playlist_title": playlist_title,
                "songs": [
                    {
                        **song,
                        "video_url": None,
                        "duration": 0,
                        "lyrics_found": None,
                        "details_ready": False
                    }
                    for song in songs
                ]
            })

        if domain == "spotify":
            song = spotify_track_data(url)

            song.update({
                "video_url": None,
                "duration": 0,
                "lyrics_found": None,
                "details_ready": False
            })

            return jsonify(song)

        options = youtube_options()
        options.update({
            "skip_download": True,
            "noplaylist": True
        })

        with yt_dlp.YoutubeDL(options) as ydl:
            info = ydl.extract_info(url, download=False)

        return jsonify({
            "title": info.get("track") or info.get("title") or "Unknown Title",
            "artist": info.get("artist") or info.get("creator") or info.get("uploader") or "Unknown Artist",
            "album": info.get("album") or "",
            "year": str(info.get("release_year") or (info.get("upload_date") or "")[:4] or ""),
            "duration": info.get("duration") or 0,
            "video_url": info.get("webpage_url") or url,
            "cover_url": info.get("thumbnail"),
            "lyrics_found": None,
            "details_ready": False
        })

    except Exception as e:
        return jsonify({"error": str(e)}), 500


@app.route("/song-details", methods=["POST"])
def song_details():
    try:
        data = request.get_json() or {}

        song = dict(data.get("song") or {})

        title = song.get("title") or ""
        artist = song.get("artist") or "Unknown Artist"

        if not song.get("video_url"):
            match = youtube_search(f"{title} {artist}")

            song["video_url"] = match["url"]
            song["duration"] = match["duration"]

        needs_video_info = (
            not song.get("cover_url")
            or not song.get("duration")
            or not song.get("artist")
            or song.get("artist") == "Unknown Artist"
        )

        if needs_video_info:
            try:
                video_info = youtube_video_info(song["video_url"])

                if not song.get("cover_url"):
                    song["cover_url"] = video_info.get("cover_url")

                if not song.get("duration"):
                    song["duration"] = video_info.get("duration") or 0

                if not song.get("artist") or song.get("artist") == "Unknown Artist":
                    song["artist"] = video_info.get("artist") or artist

                song["album"] = song.get("album") or video_info.get("album")
                song["year"] = song.get("year") or video_info.get("year")
                song["details_warning"] = None

            except Exception as e:
                song["details_warning"] = str(e)

        else:
            song["details_warning"] = None

        lyrics_found = False

        if data.get("lyrics", True):
            try:
                lyrics_found = bool(
                    get_lyrics(
                        song.get("title", ""),
                        song.get("artist", ""),
                        int(song.get("duration") or 0)
                    )
                )
            except Exception:
                pass

        song["lyrics_found"] = lyrics_found
        song["details_ready"] = bool(song.get("video_url"))

        return jsonify(song)

    except Exception as e:
        return jsonify({"error": str(e)}), 500


#======================= start download ================================

@app.route("/download", methods=["POST"])
def download():
    try:
        data = request.get_json() or {}

        if not data.get("video_url"):
            return jsonify({
                "error": "The song does not have a YouTube video URL."
            }), 400

        job_id = str(uuid.uuid4())

        options = {
            "metadata": data.get("metadata", True),
            "lyrics": data.get("lyrics", True),
            "quality": data.get("quality", "192")
        }

        with JOBS_LOCK:
            JOBS[job_id] = {
                "progress": 0,
                "message": "Starting...",
                "status": "processing",
                "file_path": None,
                "filename": None,
                "error": None,
                "created": time.time()
            }

        def worker():
            try:
                file_path, filename = download_song(
                    job_id,
                    data,
                    options
                )

                with JOBS_LOCK:
                    JOBS[job_id]["file_path"] = file_path
                    JOBS[job_id]["filename"] = filename
                    JOBS[job_id]["progress"] = 100
                    JOBS[job_id]["message"] = "Ready"
                    JOBS[job_id]["status"] = "ready"

            except Exception as e:
                with JOBS_LOCK:
                    JOBS[job_id]["status"] = "error"
                    JOBS[job_id]["error"] = str(e)

        threading.Thread(
            target=worker,
            daemon=True
        ).start()

        return jsonify({"job_id": job_id})

    except Exception as e:
        return jsonify({"error": str(e)}), 500


@app.route("/download-status/<job_id>")
def download_status(job_id):
    with JOBS_LOCK:
        job = JOBS.get(job_id)

        if not job:
            return jsonify({
                "error": "Download job not found."
            }), 404

        result = {
            "status": job["status"],
            "progress": job["progress"],
            "message": job["message"],
            "error": job["error"]
        }

        if job["status"] == "ready":
            result["download_url"] = url_for(
                "download_file",
                job_id=job_id
            )
            result["filename"] = job["filename"]

        return jsonify(result)


@app.route("/files/<job_id>")
def download_file(job_id):
    with JOBS_LOCK:
        job = JOBS.get(job_id)

        if not job or job["status"] != "ready":
            return jsonify({
                "error": "File is not ready."
            }), 404

        file_path = job["file_path"]
        filename = job["filename"]

    return send_file(
        file_path,
        mimetype="audio/mpeg",
        as_attachment=True,
        download_name=filename,
        conditional=True
    )


if __name__ == "__main__":
    app.run(debug=True, use_reloader=False)
