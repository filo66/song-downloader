// Network helpers. Every request to YouTube, Spotify or LRCLIB goes through /proxy.

export const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Used as the `fetch` of the YouTube library and by our own code.
// Headers are copied by hand because a browser Request object silently drops some of them.
export async function proxiedFetch(input, init = {}) {
    const isRequest = typeof Request !== "undefined" && input instanceof Request;
    const url = isRequest ? input.url : String(input);
    const method = (init.method || (isRequest ? input.method : "GET")).toUpperCase();

    const headers = new Headers(isRequest ? input.headers : undefined);
    if (init.headers) new Headers(init.headers).forEach((value, key) => headers.set(key, value));
    const headerObject = {};
    headers.forEach((value, key) => { headerObject[key] = value; });

    let body;
    if (method !== "GET" && method !== "HEAD") {
        if (init.body != null) body = init.body;
        else if (isRequest) body = await input.clone().arrayBuffer();
    }

    const target = new URL("/proxy", location.origin);
    target.searchParams.set("url", url);
    target.searchParams.set("headers", JSON.stringify(headerObject));
    return fetch(target, { method, body });
}

async function checked(url, headers) {
    const response = await proxiedFetch(url, { headers });
    if (!response.ok) throw new Error(`Request failed (HTTP ${response.status})`);
    return response;
}

export const fetchText = async (url, headers) => (await checked(url, headers)).text();
export const fetchJson = async (url, headers) => (await checked(url, headers)).json();
