# Apps

The apps are thin: they open your server's page and add what a web page cannot do.

| | Android | Windows | Linux |
|---|---|---|---|
| Push when the app is closed | Yes ([needs Firebase](push.md)) | Tray + system notifications | Tray + system notifications |
| Downloads | Downloads folder | Downloads folder | Downloads folder |
| Package | `.apk` | `.exe` installer | `.deb`, `.AppImage` |

A browser works too: any modern one, on any device. Add it to the home screen for an app-like window.

## First start and switching servers

On first start the app asks for your server address (for example `https://my-pc.tail1234.ts.net`). To use another server later: **Settings → This device → Switch**. The app remembers the new one.

## Download

Get them from [Releases](https://github.com/qalby-tech/pi-remote-control/releases). On Android, allow installing from your browser or file manager when asked.

## Build them yourself

You need Node 22, Rust, and the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/) for your system.

```sh
cd desktop
npm ci
npx tauri build                    # Windows: NSIS installer. Linux: .deb and AppImage
npx tauri android build --apk      # Android (needs the Android SDK and NDK)
```

Linux needs `libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev`. Android release APKs must be signed with your own key (`apksigner`).

A build made for one server can skip the address question: create `desktop/dist/server.js` with

```js
window.PI_DEFAULT_SERVER = "https://pi.example.com";
```

(it is not committed).

## Releases from GitHub Actions

Pushing a tag like `v0.5.4` runs `.github/workflows/release.yml`: it builds the Windows and Linux apps and publishes them in a release. The full process is in [Releasing](project/releasing.md). The Android job runs when these repository secrets exist: `ANDROID_KEYSTORE_B64`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`, `ANDROID_STORE_PASSWORD`, and optionally `GOOGLE_SERVICES_JSON` for push.
