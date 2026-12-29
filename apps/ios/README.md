# Filo iOS

SwiftUI app with Better Auth email/password authentication.

## Setup

1. Copy `LocalSecrets.template.plist` to `LocalSecrets.plist`.
2. Set `API_BASE_URL` to the API origin and `WEB_BASE_URL` to the Web app origin.
   Authentication and password reset use Better Auth email/password.
3. Leave `API_BASE_URL` at `http://localhost:8787` for the simulator (it shares the
   host's network stack, and ATS allows loopback over http). On a physical device
   set it to the host's LAN IP instead.

For a production release build, copy `LocalSecrets.production.template.plist` to
`LocalSecrets.plist`, keep `API_BASE_URL` at `https://api.filoreader.app`, and
set `WEB_BASE_URL` to `https://filoreader.app`. `just build-release` validates
the API and Web URLs before building.

## TestFlight

`just release` (`just ios release` from the repository root, also run by the root
`just release`) archives a signed Release build and uploads it to App Store
Connect. It appears in TestFlight once Apple finishes processing it.

1. Create the app (bundle ID `com.filo.app`) in App Store Connect, and register
   the App Group `group.com.filo.app` for the app and its share extension
   (`com.filo.app.share`).
2. Create an App Store Connect API key with the Admin role (Users and Access >
   Integrations > Team Keys). Signing is automatic: the key lets `xcodebuild`
   create the distribution certificate and provisioning profiles.
3. Copy `.env.release.example` to `.env.release.local` and set the team ID and
   the key's ID and issuer ID. The `.p8` file defaults to
   `~/.appstoreconnect/private_keys/AuthKey_<KEY_ID>.p8`.
4. Production `LocalSecrets.plist` and `GoogleService-Info.plist` are required,
   as for `just build-release`.

The build number is the commit count (`git rev-list --count HEAD`), so every
upload is higher than the last and points back to a commit. Uploading the same
commit twice is rejected; commit again before retrying an upload that App Store
Connect accepted. The version stays at `MARKETING_VERSION` in `project.yml`.
Internal testers get new builds automatically when their group has automatic
distribution on; external groups need Beta App Review for each version.

## Commands

- `just build`
- `just build-release`
- `just release` uploads a Release build to TestFlight (see above).
- `just simulator [name-or-udid]` boots a simulator (default `iPhone 17`, newest
  runtime) and opens Device Hub. Xcode 27 replaced Simulator.app with Device Hub;
  `simctl` and the `iOS Simulator` build destination are unchanged.
- `just run` builds, installs and launches the debug build on the booted simulator
  (`just ios` from the repository root).
- `just test [name-or-udid]` (`just check` runs this)
