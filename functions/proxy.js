// Cloudflare Pages Function: /proxy?url=<https url>&headers=<json>
//
// Browsers cannot talk to YouTube directly (CORS), so the page calls this function
// on its own domain and this function forwards the request.
// Page and function share one domain, so no CORS headers are needed, and requests
// coming from other websites are rejected.

const ALLOWED_HOSTS = [
    /(^|\.)youtube\.com$/,
    /(^|\.)googlevideo\.com$/,
    /(^|\.)ytimg\.com$/,
    /(^|\.)ggpht\.com$/,
    /(^|\.)googleusercontent\.com$/,
    /^open\.spotify\.com$/,
    /(^|\.)scdn\.co$/,
    /^lrclib\.net$/,
];

// Only these request headers are forwarded.
const FORWARDED_HEADERS = new Set([
    "accept", "accept-language", "content-type", "user-agent", "range",
    "origin", "referer",
    "x-goog-visitor-id", "x-youtube-client-name", "x-youtube-client-version",
    "x-origin", "x-goog-api-format-version",
]);

export async function onRequest({ request }) {
    const self = new URL(request.url);

    const origin = request.headers.get("Origin");
    if (origin && origin !== self.origin) {
        return new Response("Forbidden origin", { status: 403 });
    }
    if (request.method === "OPTIONS") {
        return new Response(null, { status: 204 });
    }

    let target;
    try {
        target = new URL(self.searchParams.get("url"));
    } catch {
        return new Response("Bad url", { status: 400 });
    }
    if (target.protocol !== "https:" || !ALLOWED_HOSTS.some((re) => re.test(target.hostname))) {
        return new Response("Host not allowed", { status: 403 });
    }

    let wanted = {};
    try {
        wanted = JSON.parse(self.searchParams.get("headers") || "{}");
    } catch { /* ignore bad header json */ }

    const headers = new Headers();
    for (const [name, value] of Object.entries(wanted)) {
        if (FORWARDED_HEADERS.has(name.toLowerCase())) headers.set(name, String(value));
    }

    // A browser cannot set Origin/Referer itself, so add the usual ones for YouTube's API.
    if (/(^|\.)youtube\.com$/.test(target.hostname)) {
        if (!headers.has("origin")) headers.set("origin", "https://www.youtube.com");
        if (!headers.has("referer")) headers.set("referer", "https://www.youtube.com/");
    }

    const init = { method: request.method, headers, redirect: "follow" };
    if (request.method !== "GET" && request.method !== "HEAD") init.body = request.body;

    let upstream;
    try {
        upstream = await fetch(target.toString(), init);
    } catch (error) {
        return new Response("Upstream fetch failed: " + error.message, { status: 502 });
    }

    const responseHeaders = new Headers(upstream.headers);
    responseHeaders.delete("set-cookie");
    responseHeaders.set("x-upstream-status", String(upstream.status));
    return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
}
