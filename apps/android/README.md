# Filo Android

Jetpack Compose app with Better Auth email/password authentication.

## Setup

1. Copy `local.properties.example` to `local.properties` if needed.
2. Set `sdk.dir` to your Android SDK path.
3. Set `apiBaseUrl`.
4. Leave `apiBaseUrl` at `http://10.0.2.2:8787` for the emulator (that address is
   the host's loopback, where `just api` listens). On a physical device set it to
   the host's LAN IP instead.
5. `webBaseUrl` (default `http://localhost:5173`) is where password reset emails
   send you. The link opens in the host's browser, so it stays on localhost even
   for the emulator, and it must be listed in the API's `BETTER_AUTH_TRUSTED_ORIGINS`.

For a production release build, set `productionApiBaseUrl` to
`https://api.filoreader.app` and keep `productionWebBaseUrl` at
`https://filoreader.app` in `local.properties`. `just build-release` rejects a
development URL and requires the release signing configuration.

## Google Play closed testing

`just release` (`just android release` from the repository root, also run by the
root `just release`) builds the signed App Bundle and uploads it to the closed testing
track with [Gradle Play Publisher](https://github.com/Triple-T/gradle-play-publisher).
The release is rolled out to the track's testers as soon as it is uploaded.

1. Create the app (`com.filo.app`) in the Play Console with Play App Signing,
   and set up the closed testing track and its testers. The release keystore in
   `local.properties` is the upload key.
2. Upload the first bundle by hand: the Play Developer API cannot publish an app
   that has never had a bundle. Build it with `just bundle`
   (`app/build/outputs/bundle/release/app-release.aab`).
3. Create a service account in Google Cloud, invite its email in the Play
   Console (Users and permissions) with permission to release to testing tracks,
   and download its JSON key.
4. Set `playServiceAccountKeyPath` to the key in `local.properties`. `playTrack`
   defaults to `alpha`, the default closed testing track; set it to the track's
   name for a custom closed track.

The versionCode is the commit count (`git rev-list --count HEAD`) for
`just bundle`, `just build-release` and `just release`, so every upload is higher
than the last and points back to a commit. Uploading the same commit twice is
rejected. The versionName stays at `versionName` in `app/build.gradle.kts`.

## Commands

- `just build`
- `just build-release` (universal APK, about 70 MB with ML Kit native libraries for every ABI)
- `just bundle` (App Bundle for Play; each device downloads only its ABI)
- `just release` uploads the App Bundle to the Play closed testing track (see above).
- `just run` builds, installs and launches the debug build (`just android` from the repository root).
- `just check` runs lint, unit tests and the debug build.

## Emulator can't reach the local API

`just emulator` cold boots on purpose: a quick-booted snapshot sometimes comes back
with an empty routing table on the virtual Wi-Fi network, and every request then
fails with `network_error` while the emulator otherwise looks online. If you hit
this on an already-running emulator, `adb shell svc wifi disable` falls back to the
working cellular interface; a cold boot fixes it properly.
