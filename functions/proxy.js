// Cloudflare Pages Function: /proxy?url=<https url>&headers=<json>
//
// The page runs in the browser, and the sites it reads (Spotify's embed pages, YouTube's oEmbed
// and playlist pages) do not allow cross-origin requests. This function fetches those pages for
// the page, and nothing else:
//
//   * https only, standard port only, no credentials in the address;
//   * GET only;
//   * one entry per host in ALLOWED below, each with the exact paths the app uses;
//   * the host allowlist is checked again on every redirect hop, so an allowed host cannot bounce
//     the request to another one;
//   * only the caller's user-agent is forwarded; every other header is set here, per site;
//   * responses over 25 MB are refused.
//
// The same-origin check below (Sec-Fetch-Site / Origin) is NOT authentication: a scripted client
// can send those headers itself. It only stops ordinary cross-origin browser use. What limits a
// scripted caller is the short list above. Bulk use is stopped by a Cloudflare rate-limiting rule
// on /proxy, which is a dashboard setting (see README).
//
// No audio is ever fetched from YouTube: googlevideo.com and the YouTube player endpoints are not
// in the list, and nothing in the app asks for them.

const ALLOWED = [
    {
        host: /^open\.spotify\.com$/,
        paths: [/^\/embed\/(?:track|album|playlist)\/[A-Za-z0-9]+\/?$/]
    },
    {
        host: /^www\.youtube\.com$/,
        paths: [/^\/oembed$/, /^\/playlist$/]
    },
    {
        // Cover art.
        host: /(^|\.)scdn\.co$/,
        paths: [/^\/image\//]
    },
    {
        host: /(^|\.)mzstatic\.com$/,
        paths: [/^\/image\/thumb\//]
    },
    {
        // Lyrics.
        host: /^lrclib\.net$/,
        paths: [/^\/api\/search$/]
    },
    {
        // Album, year, track number, genre and cover art.
        host: /^itunes\.apple\.com$/,
        paths: [/^\/search$/]
    },
    {
        // Licensed audio catalogue: item metadata and search results.
        host: /(^|\.)archive\.org$/,
        paths: [/^\/metadata\/[^/]+$/, /^\/advancedsearch\.php$/, /^\/download\//]
    },
    {
        host: /^api\.jamendo\.com$/,
        paths: [/^\/v3\.0\/tracks\/?$/]
    },
    {
        // Jamendo audio files.
        host: /^(?:prod-\d+\.storage|storage)\.jamendo\.com$/,
        paths: [/^\/$/]
    },
    {
        host: /^musicbrainz\.org$/,
        paths: [/^\/ws\/2\/recording$/]
    },
    {
        host: /^coverartarchive\.org$/,
        paths: [/^\/release\/[^/]+\/front(?:-\d+)?$/]
    }
];

const MAX_BYTES = 25 * 1024 * 1024;
const MAX_REDIRECTS = 3;

function forbidden(message) {
    return new Response(message, {
        status: 403,
        headers: { "content-type": "text/plain; charset=utf-8", "x-robots-tag": "noindex" }
    });
}

// Does this address belong to a host the app uses, on one of the paths it uses?
function allowedTarget(target, { checkPath = true } = {}) {
    if (target.protocol !== "https:") return false;
    if (target.port && target.port !== "443") return false;
    if (target.username || target.password) return false;
    const rule = ALLOWED.find((entry) => entry.host.test(target.hostname));
    if (!rule) return false;
    return checkPath ? rule.paths.some((path) => path.test(target.pathname)) : true;
}

export async function onRequest({ request }) {
    const self = new URL(request.url);

    // ---- caller check: this endpoint is for the app's own page, not for the open internet ----
    // This is convenience, not authentication: see the note at the top of the file.
    const site = (request.headers.get("sec-fetch-site") || "").toLowerCase();
    const origin = request.headers.get("origin");
    const sameOrigin = site === "same-origin" || (!!origin && origin === self.origin);
    if (!sameOrigin) return forbidden("Forbidden");

    if (request.method !== "GET") {
        return new Response("Method not allowed", { status: 405, headers: { allow: "GET" } });
    }

    // ---- target check ----
    let target;
    try {
        target = new URL(self.searchParams.get("url"));
    } catch {
        return new Response("Bad url", { status: 400 });
    }
    if (!allowedTarget(target)) return forbidden("Address not allowed");

    // ---- forward, checking every redirect hop against the host list ----
    let wanted = {};
    try {
        wanted = JSON.parse(self.searchParams.get("headers") || "{}");
    } catch { /* ignore bad header json */ }

    const headers = new Headers();
    const agent = wanted["user-agent"] ?? wanted["User-Agent"];
    if (agent) headers.set("user-agent", String(agent));
    if (/(^|\.)spotify\.com$/.test(target.hostname) && !headers.has("accept-language")) {
        headers.set("accept-language", "en");
    }
    if (/(^|\.)youtube\.com$/.test(target.hostname)) {
        headers.set("origin", "https://www.youtube.com");
        headers.set("referer", "https://www.youtube.com/");
    }

    let upstream;
    let current = target;
    try {
        for (let hop = 0; ; hop++) {
            upstream = await fetch(current.toString(), { method: "GET", headers, redirect: "manual" });
            const location = upstream.headers.get("location");
            if (upstream.status < 300 || upstream.status >= 400 || !location) break;
            if (hop >= MAX_REDIRECTS) return new Response("Too many redirects", { status: 502 });

            let next;
            try {
                next = new URL(location, current);
            } catch {
                return new Response("Bad redirect", { status: 502 });
            }
            // The destination of a redirect must be on the host list too.
            if (!allowedTarget(next, { checkPath: false })) return forbidden("Redirect not allowed");
            current = next;
        }
    } catch (error) {
        return new Response("Upstream fetch failed: " + error.message, { status: 502 });
    }

    const length = Number(upstream.headers.get("content-length")) || 0;
    if (length > MAX_BYTES) return new Response("Response too large", { status: 413 });

    const responseHeaders = new Headers();
    for (const name of ["content-type", "content-length", "content-range", "accept-ranges", "cache-control"]) {
        const value = upstream.headers.get(name);
        if (value) responseHeaders.set(name, value);
    }
    responseHeaders.set("x-robots-tag", "noindex");
    // No CORS headers on purpose: the page and this function share one origin.
    return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
}
