# Neko Mirror for Samsung Tizen

An unofficial Tizen TV port of the **NetMirror** Android TV app, built for
Samsung TVs that still run Tizen 6.0 / Chromium 76. It reuses the 10-foot UI
and player work from the [Neko Tizen](https://github.com/triggered02/anilab-tizen)
project, but talks to NetMirror's API and HLS providers through its own LAN
relay.

![Neko Mirror home](preview-home.png)
![Title detail](preview-detail.png)
![Player with English audio and subtitles](preview-player.png)
![Search](preview-search.png)
![Settings](preview-settings.png)

## Downloads

- [NekoMirror.wgt](https://github.com/triggered02/neko-mirror/releases/latest) — signed Tizen package (placeholder relay; set yours in Settings)
- [neko-mirror-relay](https://github.com/triggered02/neko-mirror/releases/latest) — prebuilt Linux x86_64 relay

## Features

- 10-foot hero with rotating featured titles and a sharp poster
- 270×405 catalogue rails, spring-animated focus ring, rail-title readout, column-preserving navigation
- Home, Browse, My List, Search, Title detail, Settings
- Provider switcher: Netflix (`nf`), Prime Video (`pv`), Hotstar (`hs`)
- Series seasons and episodes, in-player season drawer, more-like-this rail
- No OTP screen on the TV — the relay handles the provider login automatically
- Player: HTML5 + hls.js, 480p / 720p / 1080p levels, timeline, seek overlay,
  SVG controls, buffering/error/still-watching states, up-next countdown
- **Audio language menu** from the HLS master (`EXT-X-MEDIA TYPE=AUDIO`)
- **Subtitle menu** from the HLS master (`EXT-X-MEDIA TYPE=SUBTITLES`), with
  VTT/SRT/ASS parsing and the `{...}` positioning tags stripped
- Resume / Continue Watching, local My List, recent searches and cached home
- Relay health dot and provider chip in the top bar
- No original APK code is shipped or executed; the app is rebuilt HTML/CSS/JS

The target device is a **Samsung UA43AU7700KLXL** (2021, Tizen 6.0,
Chromium 76). The Tizen release artefacts are built for that generation.

## Automatic provider login

The NetMirror API expects a `Usertoken` on catalogue and playback requests. The
provider publishes its current TV login code in the OTP image served by the API
(`otp2.jpg`, currently **111111**). The relay logs in through
`/newtv/otp.php` with that published default code, caches the returned
`usertoken` in memory, and injects `Usertoken` into API requests. The TV app has
no OTP screen and does not store a token or code.

This is the provider's own published login flow, not a bypass. If NetMirror
changes the default code, set `NEKO_MIRROR_OTP` for the relay; no TV rebuild is
needed. If the provider invalidates tokens, the relay refreshes them and retries
an API call once when the response says `status: "otp"`.

## Architecture

```
Samsung TV (Tizen web app)
        |
        |  HTTP JSON + HLS + VTT
        v
Neko Mirror relay (LAN, port 8791)
   - adds NetMirror headers
   - logs in automatically and injects Usertoken
   - rewrites HLS playlists through itself
   - serves HLS segments as video/mp2t when needed
   - extracts subtitle VTT
        |
        v
tv.imgcdn.kim / newtv API  ->  rotating HLS CDNs
```

The TV browser cannot set the custom `Referer` / `X-Requested-With` headers used
by the media CDNs, and the HLS segments are sometimes served with `.jpg` or `.js`
extensions. The relay adds the headers, rewrites every playlist URI, and sniffs
segment bytes so hls.js receives the right `Content-Type`. It also avoids the
NetMirror API's rotating CDN hostnames being blocked by Tizen's CORS rules.

## Quick start

### 1. Run the relay

On an always-on Linux box on the same Wi-Fi:

```bash
python3 -m venv venv
./venv/bin/pip install -r requirements.txt
./venv/bin/python mirror_relay.py
# listens on port 8791
```

Check it:

```bash
curl http://<relay-ip>:8791/health
curl 'http://<relay-ip>:8791/nm/stream?id=<episode-id>&ott=nf'
```

Environment variables:

| Variable | Default | Purpose |
|---|---|---|
| `NEKO_MIRROR_PORT` | `8791` | Listen port |
| `NEKO_MIRROR_API` | `https://tv.imgcdn.kim` | API base, pinned (no dynamic bootstrap) |
| `NEKO_MIRROR_OTT` | `nf` | Default provider |
| `NEKO_MIRROR_OTP` | `111111` | Provider's published default login code (used only by the relay) |
| `NEKO_MIRROR_AUTO_OTP` | `1` | Set to `0` to disable automatic login |

A systemd unit is included as `neko-mirror-relay.service`; replace `__USER__`,
`__DIR__`, then install and enable it. Open `8791/tcp` on the relay host if a
firewall is active.

> Do not expose port 8791 to the public internet. The relay is intended for a
> trusted LAN: it has no authentication and acts as a narrowly allow-listed
> media/API proxy.

### 2. Install the TV app

1. TV: **Apps → press 12345 → Developer Mode ON**.
2. Set **Host PC IP** to the development machine.
3. With Tizen Studio:

```bash
sdb connect <tv-ip>:26101
tizen install -n /absolute/path/NekoMirror.wgt -t <tv-model>
```

The `.wgt` filename must not contain spaces. If a package with the same
`NekoMirror` package id is already present, install over it or remove it in
Tizen Studio.

### 3. Point Neko Mirror at the relay

The app's default relay is a placeholder (`http://192.168.1.100:8791`). Open
**Settings → Relay address**, enter your relay (for example
`http://<relay-ip>:8791`), press **Test**, then **Save**. The top-bar dot
should turn green. The relay address must be reachable from the TV on the same
LAN.

Then choose a provider (Netflix / Prime Video / Hotstar). Login is handled by
the relay; there is no code to enter on the TV.

## Build from source

Requires Tizen Studio with an active signing profile:

```bash
./build.sh <profile-name>
```

The app source is in `app/`. Set your relay in Settings, or edit
`DEFAULT_PROXY` in `app/js/data.js` before building. The default value in this
repository is deliberately a placeholder.

## Player controls

| Key | Action |
|---|---|
| Arrows | Move focus |
| Enter | Select / play-pause |
| Back | Back / close player / double-Back to exit |
| Left / Right in player | Seek −10 s / +10 s |
| Play/Pause | Toggle playback |

In the player, press **Up** to reach the timeline/controls; **Down** leaves the
control bar. The Episodes, Subtitles, and Audio panels are remote-focusable.

## Limitations and notes

- **Auto-login depends on the provider's default code:** if NetMirror changes
  it, set `NEKO_MIRROR_OTP` on the relay. The TV UI and the repository never
  contain a code-entry screen.
- **No AVPlay selector:** this port uses HTML5 + hls.js so audio tracks,
  subtitles and 1080p HLS behave consistently on Tizen 6. The player still
  contains the AVPlay fallback code inherited from Neko, but the Settings UI
  intentionally exposes only the HTML5 path.
- **Third-party CDNs rotate:** the relay allow-lists NetMirror's current CDN
  families. If NetMirror changes infrastructure, update `ALLOWED_HOST_SUFFIXES`
  and the API base.
- **No original APK is redistributed.** See [SECURITY.md](SECURITY.md) for the
  static analysis, the removed dynamic bootstrap and analytics pixel, and the
  remaining third-party risks.
- **Personal/testing use only.** This project does not host or redistribute
  video content and is not affiliated with NetMirror, Netflix, Prime Video,
  Hotstar, Samsung, or Tizen.

## Legal

Neko Mirror is an unofficial port for personal and educational use. It does not
host, store, or redistribute video content. Playback uses third-party catalogue
and player APIs; respect the rights of content owners in your region. Not
affiliated with NetMirror, Netflix, Prime Video, Hotstar, Samsung, or Tizen.

## License

MIT for the Neko Mirror code. See [LICENSE](LICENSE) and
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
