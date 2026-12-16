# Neko Mirror research notes

These notes describe how the NetMirror Android TV app's API and HLS paths were
reverse-engineered for the Tizen port. They are kept for maintenance when the
upstream service rotates hosts or changes response shapes.

## APK analysis

- Package: `app.netmirror.newtv`
- Version: `1.0`
- Permissions: `INTERNET`, `ACCESS_NETWORK_STATE` only
- Runtime: React Native + Hermes, bundle version 96
- APK SHA-256:
  `e99229ea8d49b217ef59b6e20c31cbe3de0d0e297c679a98445044ba20ad0dba`
- The login/access-code flow uses `/newtv/otp.php`; the returned `usertoken` is
  sent as `Usertoken` on later requests.

### Removed bootstrap

The APK requests `https://mobiledetect.app/checknewtv.php` and decodes a base64
`token_hash` to select its API base. A sample response was:

```json
{"token_hash":"aHR0cHM6Ly90di5pbWdjZG4ua2lt","doms":"false","mwin":"true","popwin":"true","var":"1.0"}
```

`aHR0cHM6Ly90di5pbWdjZG4ua2lt` decodes to `https://tv.imgcdn.kim`. Neko Mirror
does not use this bootstrap. The relay pins `https://tv.imgcdn.kim` by default
and supports `NEKO_MIRROR_API` for a deliberate override.

## API

Base: `https://tv.imgcdn.kim/newtv/`

Headers used by the relay:

```
User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:136.0) Gecko/20100101 Firefox/136.0 /OS.GatuNewTV v1.0
X-Requested-With: NetmirrorNewTV v1.0
Ott: nf | pv | hs
Usertoken: <optional token from otp.php>
Otp: <access code only for otp.php>
```

### Endpoints

| Endpoint | Purpose | Notes |
|---|---|---|
| `/newtv/main.php` | Home | `slider`, `post` array `{ids, cate, row}`, image patterns `imgcdn`, `imgcdn_h`, `imgcdn_v`, `detailsimgcdn`, `img_referer` |
| `/newtv/navbar.php` | Nav | provider flags; not required by this port |
| `/newtv/ott.php` | Providers | `nf`, `pv`, `hs` |
| `/newtv/search.php?s=` | Search | `searchResult:[{id,t}]` |
| `/newtv/post.php?id=` | Title detail | movie: `episodes:[null]`; series: `season:[{s,id,selected}]` and current-season `episodes` |
| `/newtv/episodes.php?id=` | Season episodes | pass a season id from `post.season` |
| `/newtv/player.php?id=` | Playback link | returns `video_link`, `referer`, `status` (often `otp` without a token) |
| `/newtv/otp.php` | Access code | send `Otp` header; returns `usertoken` |
| `/newtv/watchlist.php` | Account list | not used by the Tizen UI (local My List) |
| `/newtv/recentplay.php` | Account resume | not used by the Tizen UI (local SaveProgress) |

### Images

- Portrait poster: `https://imgcdn.kim/poster/v/<id>.jpg` (284×398)
- Landscape poster: `https://imgcdn.kim/poster/341/<id>.jpg` (341×192)
- Wide backdrop: `https://imgcdn.kim/poster/h/<id>.jpg` (1280×720)
- Episode thumbnail: `https://imgcdn.kim/epimg/150/<episode-id>.jpg`
- The API returns URLs containing a `------------------` placeholder that is
  replaced with the title or episode id. For search results, where only the
  landscape pattern is returned, the app derives the portrait URL by replacing
  `/poster/341/` with `/poster/v/`.

### Response shapes used by the app

- Home slider item: `{id, img, desc, ua, namelogo, title (often empty)}`.
- Home rail: `{ids: "id1,id2,...", cate: "Human readable name", row: "h"|"v"}`.
- Series detail: `season:[{s:"Season 5 (8 EP)", id, selected}]`,
  `episodes:[{id,t,ep,ep_desc,info:[...],complate}]`.
- Episode video: `/newtv/player.php?id=<episode-or-movie-id>`.

The Tizen app normalizes these into its own `post` objects (portrait poster,
backdrop, seasons, episode names/numbers, etc.).

## HLS behaviour

A tested NetMirror master (Stranger Things, episode `81599029`) exposed:

- 23 `EXT-X-MEDIA` declarations: 22 audio languages and one subtitle
  (`English [CC]`);
- 3 variant streams: 480p, 720p, 1080p;
- audio playlist/segment hosts that can rotate per request:
  - `s88.nm-cdn30.top`
  - `s88.nm-cdn23.top`
  - `s0022.freecdn4.top`
  - `subscdn.top` for subtitles;
- MPEG-TS segments with `.jpg` or `.js` URL extensions. Byte inspection shows
  the MPEG-TS sync byte `0x47`; the relay overrides `Content-Type` to
  `video/mp2t`.
- Subtitle playlists point at `.vtt` resources. The VTT text can include ASS-like
  positioning tags such as `{\an8}`; the player strips `{...}` tags.

### Why a relay is required

The Tizen browser cannot set the custom media `Referer`, and the API needs
custom headers. Cross-origin HLS segment requests to rotating CDN hosts also fail
or are blocked. The relay adds headers, proxies every playlist/segment through a
single LAN origin, and makes the responses CORS-safe.

### Relay endpoints

| Route | Behaviour |
|---|---|
| `/health` | JSON health/status |
| `/log` | POST client logs to relay stdout |
| `/nm/<api>` | Maps to `/newtv/<api>.php`; supports `main`, `post`, `search`, `episodes`, `player`, `ott`, `navbar`, `otp`, `watchlist`, `recentplay` |
| `/nm/stream?id=&ott=&token=` | Calls `player.php`, fetches/parses the HLS master, returns relay `link`, audio tracks and subtitle tracks |
| `/nm/hls?url=` | Fetches an HLS playlist or segment with the right headers; rewrites playlists; sniffs content type |
| `/nm/subtitle?url=` | Follows a subtitle m3u8 to VTT and returns `text/vtt` |
| `/nm/otp?otp=` | Calls `otp.php` and returns the token response |

HLS/subtitle proxying is restricted by `ALLOWED_HOST_SUFFIXES` plus the
`s<n>.nm-cdn<n>` and `s<n>.freecdn<n>` patterns. API responses and HLS metadata
are cached in memory (catalogue responses 600 s, player links 30 s).

## Test results

- Relay `/health` and `/nm/stream` returned a master with 3 levels, 22 audio
  tracks and 1 subtitle track.
- A direct hls.js test page played for >14 s with 22 audio tracks and 1
  subtitle; `audioTrackLoadError` disappeared after the rotating CDN hosts were
  added to the allow-list.
- The Tizen app loaded 140 home cards across 8 rails, Browse (28 collections),
  Search, series detail with 5 seasons / 8 episodes, and Settings.
- HLS playback in the app loaded the master, selected English audio, parsed
  ~978 VTT cues, and reported 1080p.
- **Authenticated episode playback was not verified with a valid OTP.** Testing
  without an access code produced the provider's 10-minute “too many requests /
  stop abuse” clip, which matches why the original app gates playback behind the
  OTP screen. A valid code is required for a final end-to-end content test.

## Security

See [SECURITY.md](SECURITY.md) for the complete static review, removed dynamic
bootstrap/analytics, permissions, and residual risks.
