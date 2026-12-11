# Releasing

To release, push a tag. `.github/workflows/release.yml` builds every app and publishes a GitHub release, not a draft. The release gets these assets:

| Asset | Built by |
|---|---|
| `pi.remote_<ver>_x64-setup.exe` (Windows, NSIS) | `desktop` job, `windows-latest`, tauri-action |
| `pi.remote_<ver>_amd64.deb`, `pi.remote_<ver>_amd64.AppImage` (Linux) | `desktop` job, `ubuntu-22.04`, tauri-action |
| `pi-remote.apk` (Android, signed) | `android` job: Tauri Android build, then `zipalign` and `apksigner` |

The server and interface are not packaged. Users install them from git with the installers, and running an installer again updates them.

## Steps

1. **Bump the version** in both places the apps read it:
   - `desktop/src-tauri/tauri.conf.json` → `"version"`
   - `desktop/src-tauri/Cargo.toml` → `version` (then `cargo check` updates `Cargo.lock`)
2. **Check** as in [development](development.md#checking-a-change), commit, and push to `main`. Wait for CI to pass.
3. **Optional dry run.** `gh workflow run release.yml --ref main` builds every platform without publishing. Use it after changing the workflow.
4. **Tag and push:**
   ```sh
   git tag v0.5.4 && git push origin v0.5.4
   ```
5. **Check the release page.** It should list four assets. If a job fails, fix the problem, bump the patch version and tag again. Do not move an existing tag.

## Secrets (GitHub → Settings → Secrets and variables → Actions)

| Secret | Needed for | Notes |
|---|---|---|
| `ANDROID_KEYSTORE_B64` | APK | The release keystore (`.jks`), base64-encoded. Without it, the Android job does nothing. |
| `ANDROID_KEY_ALIAS` | APK | The key alias in the keystore |
| `ANDROID_KEY_PASSWORD`, `ANDROID_STORE_PASSWORD` | APK | Both passwords; for a PKCS12 keystore they are the same |
| `GOOGLE_SERVICES_JSON` | Push on Android | Optional. The Firebase `google-services.json` for app id `dev.kamil.piremote`. Without it, the APK has no push. **This secret is not set yet.** |

`GITHUB_TOKEN` is provided automatically and has `contents: write`.

**The keystore must never change.** Android only installs an update over an existing app when both are signed with the same key. A new key means every user has to uninstall first. The maintainer keeps the keystore and its password file offline, outside the repository.

To set secrets from a terminal, use `gh secret set NAME -R qalby-tech/pi-remote-control < file`. Redirect from a file rather than piping with `echo`, which adds a newline.

## Building by hand

```sh
cd desktop && npm ci
npx tauri build                          # on Windows: .exe; on Linux: .deb + .AppImage
NDK_HOME=$ANDROID_HOME/ndk/27.0.12077973 npx tauri android build --apk
# then zipalign + apksigner, exactly as in release.yml
```

A build meant for one server can skip the address question if you add `desktop/dist/server.js` with `window.PI_DEFAULT_SERVER = "https://…";`. That file is not committed.

## History

| Version | Date | Notes |
|---|---|---|
| 0.5.3 | 2026-12-11 | First release with the APK built by CI. `setup-android` now installs `platform-tools` only (the old `tools` package is gone). |
| 0.5.0 to 0.5.2 | 2026-12-11 | First CI releases (drafts or no APK). Deleted, but their tags remain. |
| 0.4.x and older | | Built by hand, never published on GitHub |
