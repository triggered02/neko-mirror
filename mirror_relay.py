#!/usr/bin/env python3
"""Neko Mirror relay: proxies the NetMirror API and HLS with required headers.

The Tizen TV browser cannot set the Referer header on media requests and must
not be relied on for the NetMirror API's custom headers. This small LAN relay
adds the headers, rewrites HLS playlists through itself, and returns CORS-safe
responses. It is intentionally dependency-light: only `requests` is needed.
"""
import json
import os
import re
import sys
import threading
import time
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urljoin, urlparse, quote, unquote

import requests

PORT = int(os.environ.get("NEKO_MIRROR_PORT", "8791"))
API_BASE = os.environ.get("NEKO_MIRROR_API", "https://tv.imgcdn.kim").rstrip("/")
DEFAULT_OTT = os.environ.get("NEKO_MIRROR_OTT", "nf")
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:136.0) Gecko/20100101 Firefox/136.0 /OS.GatuNewTV v1.0"
XRW = "NetmirrorNewTV v1.0"
DEFAULT_REFERER = "https://net89.cc"

ALLOWED_HOST_SUFFIXES = (
    "tv.imgcdn.kim", "imgcdn.kim", "net89.cc", "subscdn.top",
    "freecdn4.top", "freecdn3.top", "freecdn2.top", "freecdn1.top",
    "nm-cdn30.top", "nm-cdn23.top", "makhi23.top",
    "netflix.com", "nflxso.net", "nflximg.net",
)

API_PATHS = {
    "main": "main.php",
    "post": "post.php",
    "search": "search.php",
    "episodes": "episodes.php",
    "player": "player.php",
    "ott": "ott.php",
    "navbar": "navbar.php",
    "watchlist": "watchlist.php",
    "recentplay": "recentplay.php",
}

_cache = {}
_cache_lock = threading.Lock()
_thread = threading.local()

# NetMirror publishes a default login code (the OTP image served by the API
# currently reads "111111 is OTP for Login"). The relay acquires the usertoken
# automatically so the TV never needs an OTP screen. Override with
# NEKO_MIRROR_OTP if the provider ever changes the code.
AUTO_OTP_ENABLED = os.environ.get("NEKO_MIRROR_AUTO_OTP", "1").lower() not in ("0", "false", "no")
AUTO_OTP_CODE = os.environ.get("NEKO_MIRROR_OTP", "111111").strip()
AUTO_OTP_TTL = int(os.environ.get("NEKO_MIRROR_TOKEN_TTL", "1800"))
_auto_tokens = {}
_auto_token_lock = threading.Lock()


def session():
    s = getattr(_thread, "session", None)
    if s is None:
        s = requests.Session()
        s.headers.update({"Connection": "keep-alive"})
        _thread.session = s
    return s


def cache_get(key, ttl):
    now = time.time()
    with _cache_lock:
        v = _cache.get(key)
        if v and now - v[0] < ttl:
            return v[1], v[2]
    return None


def cache_set(key, body, ctype):
    with _cache_lock:
        if len(_cache) > 512:
            for k in list(_cache.keys())[:128]:
                _cache.pop(k, None)
        _cache[key] = (time.time(), body, ctype)


def fetch_auto_token(ott):
    """Log in with the provider's published default OTP and return a usertoken."""
    if not AUTO_OTP_ENABLED or not AUTO_OTP_CODE:
        return ""
    headers = {
        "User-Agent": UA,
        "X-Requested-With": XRW,
        "Ott": ott or DEFAULT_OTT,
        "Otp": AUTO_OTP_CODE,
        "Accept": "application/json",
    }
    r = session().get(API_BASE + "/newtv/otp.php", headers=headers, timeout=25)
    r.raise_for_status()
    data = r.json()
    if data.get("status") == "ok" and data.get("usertoken"):
        return data["usertoken"]
    return ""


def get_auto_token(ott, force=False):
    if not AUTO_OTP_ENABLED or not AUTO_OTP_CODE:
        return ""
    key = ott or DEFAULT_OTT
    with _auto_token_lock:
        now = time.time()
        entry = _auto_tokens.get(key)
        if entry and not force and (now - entry[1]) < AUTO_OTP_TTL:
            return entry[0]
        token = fetch_auto_token(key)
        if token:
            _auto_tokens[key] = (token, now)
        return token


def host_allowed(url):
    try:
        host = (urlparse(url).hostname or "").lower()
    except Exception:
        return False
    if not host:
        return False
    for suffix in ALLOWED_HOST_SUFFIXES:
        if host == suffix or host.endswith("." + suffix):
            return True
    # NetMirror rotates numbered CDN hosts such as s88.nm-cdn23.top.
    if re.match(r"^s\d+\.nm-cdn\d+\.(top|com|net|xyz)$", host):
        return True
    if re.match(r"^s\d+\.freecdn\d+\.(top|com|net|xyz)$", host):
        return True
    return False


def upstream_json(path, query, ott, token, otp=None, referer=None, ttl=60):
    auto = path != "otp" and AUTO_OTP_ENABLED and not token
    if auto:
        token = get_auto_token(ott)
    key = ("api", path, tuple(sorted(query.items())), ott, token, otp)
    cached = cache_get(key, ttl)
    if cached:
        return cached
    params = []
    for k, v in query.items():
        if k in ("ott", "token", "ref", "otp"):
            continue
        params.append((k, v))
    url = API_BASE + "/newtv/" + path
    last = None
    for attempt in range(4):
        headers = {
            "User-Agent": UA,
            "X-Requested-With": XRW,
            "Ott": ott or DEFAULT_OTT,
            "Accept": "application/json",
        }
        if token:
            headers["Usertoken"] = token
        if otp:
            headers["Otp"] = otp
        if referer:
            headers["Referer"] = referer
        try:
            r = session().get(url, params=params, headers=headers, timeout=25)
            r.raise_for_status()
            body = r.content
            ctype = r.headers.get("content-type", "application/json; charset=utf-8")
            if auto and path != "otp":
                try:
                    payload = json.loads(body.decode("utf-8", "replace"))
                    if payload.get("status") == "otp":
                        token = get_auto_token(ott, force=True)
                        if token:
                            key = ("api", path, tuple(sorted(query.items())), ott, token, otp)
                            continue
                except Exception:
                    pass
            if ttl:
                cache_set(key, body, ctype)
            return body, ctype
        except Exception as exc:
            last = exc
            time.sleep(0.4 * (attempt + 1))
    raise last


def rewrite_playlist(text, base_url, relay_origin):
    out = []
    for raw in text.splitlines():
        line = raw.strip()
        if line.startswith("#"):
            def repl(match):
                uri = match.group(1)
                absolute = urljoin(base_url, uri)
                return 'URI="' + relay_origin + "/nm/hls?url=" + quote(absolute, safe="") + '"'
            line = re.sub(r'URI="([^"]+)"', repl, raw)
            out.append(line)
        elif line:
            absolute = urljoin(base_url, line)
            out.append(relay_origin + "/nm/hls?url=" + quote(absolute, safe=""))
        else:
            out.append(raw)
    return "\n".join(out) + ("\n" if text.endswith("\n") else "")


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "NekoMirrorRelay/1.0"

    def _send(self, code, body, ctype="application/json; charset=utf-8", extra=None):
        if isinstance(body, str):
            body = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "*")
        self.send_header("Access-Control-Allow-Methods", "GET,POST,OPTIONS")
        self.send_header("Cache-Control", "no-store")
        if extra:
            for k, v in extra.items():
                self.send_header(k, v)
        self.end_headers()
        try:
            self.wfile.write(body)
        except Exception:
            pass

    def _json(self, code, payload):
        self._send(code, json.dumps(payload), "application/json; charset=utf-8")

    def log_message(self, fmt, *args):
        msg = fmt % args
        msg = re.sub(r"\?[^ \"]*", "?REDACTED", msg)
        sys.stdout.write("%s %s %s\n" % (time.strftime("%Y-%m-%d %H:%M:%S"), self.client_address[0], msg))
        sys.stdout.flush()

    def do_OPTIONS(self):
        self._send(204, b"", "text/plain")

    def do_GET(self):
        try:
            self._handle()
        except Exception as exc:
            traceback.print_exc()
            self._json(502, {"ok": False, "error": str(exc)})

    def do_POST(self):
        length = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(length) if length else b""
        if self.path.startswith("/log"):
            sys.stdout.write("CLIENT %s\n" % body.decode("utf-8", "replace"))
            sys.stdout.flush()
            self._json(200, {"ok": True})
            return
        self._json(404, {"ok": False, "error": "not found"})

    def relay_origin(self):
        host = self.headers.get("Host") or ("%s:%s" % (self.server.server_address[0], self.server.server_address[1]))
        return "http://" + host

    def _handle(self):
        parsed = urlparse(self.path)
        qs = parse_qs(parsed.query)
        flat = {k: v[-1] for k, v in qs.items() if v}
        if parsed.path == "/health":
            self._json(200, {"ok": True, "time": int(time.time()), "service": "neko-mirror", "auto_otp": AUTO_OTP_ENABLED})
            return
        if parsed.path == "/log":
            self._json(200, {"ok": True})
            return
        if parsed.path.startswith("/nm/stream"):
            self._serve_stream(flat)
            return
        if parsed.path.startswith("/nm/hls"):
            self._serve_hls(flat)
            return
        if parsed.path.startswith("/nm/subtitle"):
            self._serve_subtitle(flat)
            return
        if parsed.path.startswith("/nm/"):
            name = parsed.path[len("/nm/"):].strip("/")
            if name.endswith(".php"):
                name = name[:-4]
            path = API_PATHS.get(name)
            if not path:
                self._json(404, {"ok": False, "error": "unknown endpoint"})
                return
            ott = flat.get("ott") or DEFAULT_OTT
            token = flat.get("token") or self.headers.get("X-Nm-Token") or ""
            otp = flat.get("otp") or None
            referer = flat.get("ref") or None
            ttl = 60
            if name in ("main", "post", "episodes", "ott", "navbar", "search"):
                ttl = 600
            body, ctype = upstream_json(path, flat, ott, token, otp, referer, ttl)
            self._send(200, body, ctype)
            return
        self._json(404, {"ok": False, "error": "not found"})

    def _upstream_media(self, url, referer):
        if not url.startswith("https://"):
            raise ValueError("only https URLs are allowed")
        if not host_allowed(url):
            raise ValueError("host not allowed: " + urlparse(url).hostname)
        headers = {
            "User-Agent": UA,
            "X-Requested-With": XRW,
            "Referer": referer or DEFAULT_REFERER,
            "Accept": "*/*",
        }
        return session().get(url, headers=headers, timeout=40, stream=True)


    def _serve_stream(self, flat):
        """player.php + parsed HLS master tracks, in one JSON response."""
        key = ("stream", flat.get("id", ""), flat.get("ott") or DEFAULT_OTT, flat.get("token") or "")
        cached = cache_get(key, 30)
        if cached:
            body, ctype = cached
            self._send(200, body, ctype)
            return
        rid = flat.get("id", "")
        if not rid:
            self._json(400, {"ok": False, "error": "missing id"})
            return
        ott = flat.get("ott") or DEFAULT_OTT
        token = flat.get("token") or self.headers.get("X-Nm-Token") or ""
        body, _ = upstream_json("player.php", flat, ott, token, None, None, 30)
        player = json.loads(body.decode("utf-8", "replace"))
        video = player.get("video_link") or ""
        if not video:
            self._json(502, {"ok": False, "error": "no stream link"})
            return
        referer = player.get("referer") or DEFAULT_REFERER
        audio = []
        subtitles = []
        try:
            r = self._upstream_media(video, referer)
            try:
                text = r.content.decode("utf-8", "replace")
                if text.lstrip().startswith("#EXTM3U"):
                    for line in text.splitlines():
                        if not line.startswith("#EXT-X-MEDIA:"):
                            continue
                        attrs = {}
                        for m in re.finditer(r'([A-Z0-9-]+)=("[^"]*"|[^,]*)', line):
                            attrs[m.group(1)] = m.group(2).strip('"')
                        typ = attrs.get("TYPE", "")
                        uri = attrs.get("URI", "")
                        if not uri:
                            continue
                        if typ == "AUDIO":
                            audio.append({
                                "label": attrs.get("NAME") or attrs.get("LANGUAGE") or "Audio",
                                "lang": attrs.get("LANGUAGE") or "",
                                "default": attrs.get("DEFAULT") == "YES",
                                "url": uri,
                            })
                        elif typ == "SUBTITLES":
                            subtitles.append({
                                "label": attrs.get("NAME") or attrs.get("LANGUAGE") or "Subtitle",
                                "lang": attrs.get("LANGUAGE") or "",
                                "default": attrs.get("DEFAULT") == "YES",
                                "url": uri,
                                "format": "vtt",
                            })
            finally:
                r.close()
        except Exception as exc:
            # Playback can still succeed if only track discovery failed.
            sys.stdout.write("track parse failed: %s\n" % exc)
        payload = {
            "status": player.get("status", ""),
            "title": player.get("title", ""),
            "ep": player.get("ep", ""),
            "ep_title": player.get("ep_title", ""),
            "referer": referer,
            "video_link": video,
            "link": self.relay_origin() + "/nm/hls?url=" + quote(video, safe=""),
            "audio": audio,
            "subtitles": subtitles,
        }
        out = json.dumps(payload).encode("utf-8")
        self._send(200, out, "application/json; charset=utf-8")
        cache_set(key, out, "application/json; charset=utf-8")

    def _serve_hls(self, flat):
        url = flat.get("url", "")
        if not url:
            self._json(400, {"ok": False, "error": "missing url"})
            return
        referer = flat.get("ref") or DEFAULT_REFERER
        key = ("hls", url, referer)
        cached = cache_get(key, 120)
        if cached:
            body, ctype = cached
            self._send(200, body, ctype)
            return
        r = self._upstream_media(url, referer)
        try:
            ctype = r.headers.get("content-type", "application/octet-stream")
            is_playlist = "mpegurl" in ctype.lower() or "m3u" in ctype.lower()
            if is_playlist:
                text = r.content.decode("utf-8", "replace")
                body = rewrite_playlist(text, r.url, self.relay_origin()).encode("utf-8")
                self._send(200, body, "application/vnd.apple.mpegurl")
                cache_set(key, body, "application/vnd.apple.mpegurl")
                return
            data = r.content
            # The NetMirror CDNs serve MPEG-TS with image/jpeg or application/javascript
            # content types. Make the type explicit so hls.js never guesses badly.
            if data[:1] == b"G":
                ctype = "video/mp2t"
            elif data[:4] in (b"ftyp", b"styp"):
                ctype = "video/mp4"
            elif data[:6] == b"WEBVTT":
                ctype = "text/vtt"
            elif "json" in ctype.lower():
                ctype = "application/octet-stream"
            # Playlist detection can fail on odd CDNs; fall back to content sniffing.
            if data[:7] == b"#EXTM3U":
                text = data.decode("utf-8", "replace")
                body = rewrite_playlist(text, r.url, self.relay_origin()).encode("utf-8")
                self._send(200, body, "application/vnd.apple.mpegurl")
                return
            self._send(200, data, ctype)
            if len(data) < 2 * 1024 * 1024 and ctype in ("video/mp2t", "video/mp4", "text/vtt"):
                cache_set(key, data, ctype)
        finally:
            r.close()

    def _serve_subtitle(self, flat):
        url = flat.get("url", "")
        if not url:
            self._json(400, {"ok": False, "error": "missing url"})
            return
        referer = flat.get("ref") or DEFAULT_REFERER
        key = ("sub", url, referer)
        cached = cache_get(key, 1800)
        if cached:
            body, ctype = cached
            self._send(200, body, ctype)
            return
        r = self._upstream_media(url, referer)
        try:
            text = r.content.decode("utf-8", "replace")
            if text.lstrip().startswith("#EXTM3U"):
                sub_url = None
                for line in text.splitlines():
                    line = line.strip()
                    if line and not line.startswith("#"):
                        sub_url = urljoin(r.url, line)
                        break
                if not sub_url:
                    raise ValueError("subtitle playlist has no segment")
                r.close()
                r = self._upstream_media(sub_url, referer)
                text = r.content.decode("utf-8", "replace")
            body = text.encode("utf-8")
            self._send(200, body, "text/vtt; charset=utf-8")
            cache_set(key, body, "text/vtt; charset=utf-8")
        finally:
            r.close()


class Server(ThreadingHTTPServer):
    request_queue_size = 64
    daemon_threads = True
    allow_reuse_address = True


def main():
    print("Neko Mirror relay on port %s (API %s)" % (PORT, API_BASE), flush=True)
    srv = Server(("0.0.0.0", PORT), Handler)
    srv.serve_forever()


if __name__ == "__main__":
    main()
