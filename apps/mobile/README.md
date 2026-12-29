# Devora mobile

The Expo SDK 56 app hosts the same Studio editor, terminal, account and workspace flows as the web client. Native code owns the safe area, keyboard resizing, loading and retry screens, Android back handling and optional haptics. Studio owns drafts, the coding keyboard and reconnect behavior. A working Studio and Core are required.

## Development

1. From the repository root, run `pnpm install --frozen-lockfile` and `pnpm dev`. Keep local authentication on loopback.
2. Use an iOS simulator on the same Mac or an Android device or emulator with `adb reverse tcp:3000 tcp:3000`. The development app defaults to `http://localhost:3000`. This must match Core's Studio origin.
3. Run `pnpm --filter @devora/mobile start --localhost --port 8090`. For USB Android development also reverse the Metro port with `adb reverse tcp:8090 tcp:8090`. Launch a compatible local Expo client. An Expo runtime must permit loopback HTTP for this development path. Do not enable arbitrary network cleartext or expose the test login publicly.
4. Tap **Continue locally**. Create a small static workspace, edit and save a file, rotate the device and verify keyboard access. Open Intelligence to try the offline provider when enabled.

For an approved HTTPS environment configure `EXPO_PUBLIC_STUDIO_ORIGIN` with a bare HTTPS DNS origin at build time. Match Core's exact origin. No trailing slash, path, query, fragment, credentials, explicit default port or tokens. Public Expo values ship to every device. Release bundles without this setting show an explanation and make no network request. Authentication on a remote environment still requires a native browser handoff before this app can ship.

## Native boundary

- Only the Studio root and its hash routes are accepted for document navigation. The library origin list includes every scheme to prevent automatic OS handoff before the exact policy runs. New windows and off-origin documents are blocked. Web requests still require server-side session, CSRF and ownership checks.
- Studio retains the HttpOnly cookie in WebView storage. No native token bridge or credentials in JavaScript, deep links or application settings. The shell disables shared and third-party cookies, file access, mixed content, geolocation, capture requests and WebView debugging.
- A bounded version-1 haptic message carries only a selection, success or error signal. It is checked against the reported URL, limited to 128 characters and throttled to one every 250 ms. The reported URL may identify the main frame even for subframes. Do not add privileged operations to this bridge.
- External GitHub sign-in and cross-origin preview navigation are intentionally unavailable in this shell. Use web Studio for those workflows. Before remote native sign-in, implement system-browser authorization with PKCE, verified return links, a one-use server exchange and native secure storage if refresh tokens are introduced. Preview requires a separate isolated viewer with no Studio bridge or cookies.
- The app does not suppress platform TLS errors or inject login tokens. Draft recovery is best effort following a WebView crash. Save regularly.

## Validation

From the repository root:

```sh
pnpm --filter @devora/mobile run typecheck
pnpm exec vitest run apps/mobile
CI=1 EXPO_OFFLINE=1 EXPO_NO_TELEMETRY=1 pnpm --filter @devora/mobile run export --max-workers 2
```

The final command packages Android and iOS JavaScript and assets offline. It does not build, sign or publish native binaries. Native testing still requires Android SDK tooling with an emulator or device, and Xcode on macOS for the iOS simulator or device. Verify orientation, display cutouts, external keyboards, screen readers, clipboard, WebView navigation, haptics, session expiry, offline recovery and low-memory process termination on both platforms.

## Asset

`assets/icon.png` is a 1024-pixel rendering of the original Devora symbol in `apps/web/public/devora.svg`. To regenerate from this directory:

```sh
inkscape ../web/public/devora.svg --export-filename="$PWD/assets/icon.png" --export-width=1024 --export-height=1024 --export-area="-6:-6:50:50" --export-background="#101015" --export-background-opacity=1
```
