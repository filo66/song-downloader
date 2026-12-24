// ==UserScript==
// @name         Song Downloader helper
// @namespace    song-downloader
// @version      1.0
// @description  Lets the Song Downloader website send its requests (YouTube, Spotify, lyrics) from your own device.
// @match        https://master-song-downloader.pages.dev/*
// @run-at       document-start
// @grant        GM_xmlhttpRequest
// @connect      youtube.com
// @connect      googlevideo.com
// @connect      ytimg.com
// @connect      ggpht.com
// @connect      googleusercontent.com
// @connect      spotify.com
// @connect      scdn.co
// @connect      lrclib.net
// ==/UserScript==

// How it works: the website asks this script (through window.postMessage) to make a request.
// The script makes it with GM_xmlhttpRequest, which is allowed to call other websites, so the request
// leaves from your device. Only the hosts listed below are allowed, and only for our own website.

(function () {
    "use strict";

    var ALLOWED_HOSTS = [
        /(^|\.)youtube\.com$/, /(^|\.)googlevideo\.com$/, /(^|\.)ytimg\.com$/, /(^|\.)ggpht\.com$/,
        /(^|\.)googleusercontent\.com$/, /^open\.spotify\.com$/, /(^|\.)scdn\.co$/, /^lrclib\.net$/
    ];
    var SENT_HEADERS = {
        "accept": 1, "accept-language": 1, "content-type": 1, "user-agent": 1, "range": 1,
        "origin": 1, "referer": 1, "x-goog-visitor-id": 1, "x-youtube-client-name": 1,
        "x-youtube-client-version": 1, "x-origin": 1, "x-goog-api-format-version": 1
    };
    var KEPT_HEADERS = ["content-type", "content-length", "content-range", "accept-ranges"];
    var ORIGIN = window.location.origin;

    function reply(data) {
        window.postMessage(data, ORIGIN);
    }

    function parseHeaders(text) {
        var out = {};
        String(text || "").split(/\r?\n/).forEach(function (line) {
            var index = line.indexOf(":");
            if (index < 1) return;
            var name = line.slice(0, index).trim().toLowerCase();
            if (KEPT_HEADERS.indexOf(name) !== -1) out[name] = line.slice(index + 1).trim();
        });
        return out;
    }

    window.addEventListener("message", function (event) {
        var message = event.data;
        if (event.origin !== ORIGIN || !message) return;

        if (message.type === "songbridge-ping") {
            reply({ type: "songbridge-ready", version: 1 });
            return;
        }
        if (message.type !== "songbridge-request") return;

        var id = message.id;
        var url;
        try { url = new URL(message.url); } catch (error) { reply({ type: "songbridge-response", id: id, error: "bad url" }); return; }
        if (url.protocol !== "https:" || !ALLOWED_HOSTS.some(function (pattern) { return pattern.test(url.hostname); })) {
            reply({ type: "songbridge-response", id: id, error: "host not allowed" });
            return;
        }

        var headers = {};
        Object.keys(message.headers || {}).forEach(function (name) {
            if (SENT_HEADERS[name.toLowerCase()]) headers[name] = String(message.headers[name]);
        });

        GM_xmlhttpRequest({
            method: message.method || "GET",
            url: url.toString(),
            headers: headers,
            data: message.body == null ? undefined : message.body,
            responseType: "arraybuffer",
            anonymous: true,          // do not send or store the visitor's cookies
            timeout: 60000,
            onload: function (response) {
                reply({
                    type: "songbridge-response", id: id,
                    status: response.status, headers: parseHeaders(response.responseHeaders), body: response.response
                });
            },
            onerror: function () { reply({ type: "songbridge-response", id: id, error: "network error" }); },
            ontimeout: function () { reply({ type: "songbridge-response", id: id, error: "timed out" }); }
        });
    });

    reply({ type: "songbridge-ready", version: 1 });
})();
