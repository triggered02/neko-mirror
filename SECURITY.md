# Security review: NetMirrorTV.apk and the Neko Mirror port

## Scope

This review covers the provided **NetMirrorTV.apk** (`app.netmirror.newtv`,
versionName `1.0`, ~59 MB) and the rebuilt **Neko Mirror** code in this
repository.

The APK was inspected statically: manifest, permissions, components, native
libraries, and the extracted Hermes bytecode bundle (bundle version 96,
decompiled with `hermes-dec`). Network behavior was exercised only through the
NetMirror HTTP API and HLS CDNs from the LAN relay. The APK was **not** executed
inside a full malware sandbox and this is not a substitute for a commercial
mobile threat scan. No original APK code is shipped or executed by Neko Mirror.

- APK SHA-256: `e99229ea8d49b217ef59b6e20c31cbe3de0d0e297c679a98445044ba20ad0dba`

## Summary

No classic spyware/trojan indicators were found in the supplied APK:

- permissions are only `INTERNET` and `ACCESS_NETWORK_STATE`;
- no SMS, contacts, call-log, location, camera, microphone, external-storage,
  accessibility-service, screen-overlay, device-admin, or installation-package
  privileges;
- no exported services with suspicious intent filters were identified;
- no hidden background uploader for contacts, files, clipboard, or SMS was found;
- native libraries are the usual React Native / Hermes / MMKV / screens / image /
  SVG stack, not a custom packer or dropper.

Two **privacy-relevant but not malware** behaviours were removed in the port:

1. **Dynamic API bootstrap.** The APK requests
   `https://mobiledetect.app/checknewtv.php` (and fallback domains) and decodes a
   base64 `token_hash` to choose its API host, e.g. `https://tv.imgcdn.kim`. A
   compromised bootstrap could redirect the whole app to a different API host.
   Neko Mirror does not call `mobiledetect.app`; the relay pins
   `https://tv.imgcdn.kim` and allows overriding it only with the explicit
   `NEKO_MIRROR_API` environment variable.
2. **Analytics pixel.** API responses contain a `whos.amung.us` tracking image
   URL (`t`). The port ignores it. It is never rendered or fetched.

The access-code screen is an **access/personalisation flow**, not malware. The
original APK sends a 6-digit code to `/newtv/otp.php`, stores the returned
`usertoken`, and sends it as the `Usertoken` header. The provider's own OTP
image (`otp2.jpg`) currently advertises the default code **111111**.

Neko Mirror removes the code-entry screen from the TV. Its relay logs in
automatically with that published default code, keeps the `usertoken` in memory,
and sends it as `Usertoken`. This is the provider's own login flow, not a
bypass. The token is not written to the TV's `localStorage` and all query strings
are redacted from relay logs.

## Android package details

| Item | Value |
|---|---|
| Package | `app.netmirror.newtv` |
| Version name | `1.0` |
| App name | NetMirror |
| Platform | React Native + Hermes |
| Hermes bundle version | 96 |
| Permissions | `INTERNET`, `ACCESS_NETWORK_STATE` |
| Components | `MainApplication`, `MainActivity`, standard AndroidX startup/profileinstaller, Glide support |
| Suspicious exported services | none found |
| Accessibility / overlay / admin / SMS / contacts / location | not requested |

### Native libraries observed

The extracted ABI directory contains the expected React Native stack: Hermes,
Yoga, MMKV, screens, SVG, image/fresco helpers, and standard Android/Glide
bridges. No custom native executable or loader with obvious hidden C2 strings
was found in the strings analysis.

### Network endpoints

- API base: `https://tv.imgcdn.kim/newtv/*.php`
- Alternate/base host seen in response data: `mobiledetects.com` (not used by
  this port)
- HLS/image hosts: rotating `*.nm-cdn*.top` and `*.freecdn*.top` hosts,
  `subscdn.top`, `imgcdn.kim`, Netflix image hosts
- Dynamic bootstrap: `mobiledetect.app/checknewtv.php` (removed from the port)
- Analytics: `whos.amung.us` tracker (ignored by the port)

### API endpoints used

`navbar.php`, `main.php`, `ott.php`, `search.php`, `post.php`, `episodes.php`,
`player.php`, `otp.php`. The relay also exposes `watchlist.php` and
`recentplay.php` mappings, though the current Tizen UI uses local My List and
resume state.

### Required API headers (injected by the relay)

```
User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:136.0) Gecko/20100101 Firefox/136.0 /OS.GatuNewTV v1.0
X-Requested-With: NetmirrorNewTV v1.0
Ott: nf | pv | hs
Usertoken: <OTP token>
Otp: <access code, only on the relay's internal otp.php login>
Referer: https://net89.cc (media requests)
```

## What Neko Mirror does differently

- Rebuilt as static HTML/CSS/JS for Tizen; no Android WebView, no React Native,
  no Hermes bundle, no APK libraries are included.
- No `mobiledetect.app` bootstrap and no `whos.amung.us` tracker.
- Same NetMirror HTTP API and HLS/CDN providers, accessed through a LAN relay on
  port 8791.
- Relay order:
  1. adds the required headers;
  2. injects `Ott` and its automatically obtained `Usertoken` without logging values;
  3. allow-lists media hosts before proxying HLS/subtitle URLs;
  4. rewrites HLS playlists through itself and sniffs segment bytes so
     `.jpg`/`.js` MPEG-TS segments are served as `video/mp2t`;
  5. extracts subtitle VTT from HLS subtitle playlists.
- The TV app does not store tokens or access codes. The relay obtains the
  provider `usertoken` automatically and keeps it in memory, refreshed every
  `NEKO_MIRROR_TOKEN_TTL` seconds (default 1800) or when the API answers
  `status: "otp"`. Nothing is persisted to disk.
- The default auto-login code is `NEKO_MIRROR_OTP` (default `111111`). If the
  provider changes it, update the relay environment; no TV rebuild is needed.
- Relay logs redact every query string, so tokens and access-code values are not
  written to logs.
- The relay cache is in-memory only and is lost on restart.

## Relay hardening notes

- The relay has **no authentication** and is meant for a trusted LAN. Do not
  port-forward 8791 to the internet.
- HLS/subtitle proxying is restricted to the suffix allow-list in
  `mirror_relay.py` plus the numbered `s<n>.nm-cdn<n>` / `s<n>.freecdn<n>` CDN
  families. Revisit the list when NetMirror changes infrastructure.
- CORS is `*` for ease of use by the TV browser. If the relay host is shared with
  untrusted devices, restrict it to LAN origin(s).
- Tokens may appear in browser devtools/network requests by design (the TV must
  send them to the relay). Avoid screen-sharing devtools and keep the relay host
  physically/network trusted.
- The original dynamic bootstrap and third-party analytics pixel are the two
  behaviours a cautious user should care about; both are absent from this port.
- The relay uses the provider's published default login code; this is still a
  third-party access-control flow and may stop working if NetMirror changes it.

## Limits

- This is a static review plus live API/HLS testing, not a full dynamic malware
  analysis of every native code path.
- NetMirror is a third-party service with rotating infrastructure. Endpoint
  behaviour, HLS hosts, and access-code requirements may change.
- Content is third-party and not hosted by this project. See the legal note in
  [README.md](README.md).
