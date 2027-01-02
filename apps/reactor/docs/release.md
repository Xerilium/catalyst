# Releasing Reactor

Reactor ships as one installer per platform, built with electron-builder. The app is bundled by esbuild, so an installed copy needs no Node, package manager, or checkout.

## Build

- `pnpm package:dir`: unpacked app in `release/`, unsigned. Use it to smoke-test.
- `pnpm package`: installer for the current OS, unsigned.
- `RELEASE=1 pnpm package`: signed installer; fails when a signing input is missing.

Build each platform on its own OS: dmg and zip on macOS, NSIS on Windows, AppImage and deb on Linux.

## Signing inputs (CI secrets)

| Platform | Inputs |
| --- | --- |
| macOS | `CSC_LINK`, `CSC_KEY_PASSWORD` (Developer ID Application certificate), `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` (notarization) |
| Windows | `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD` (code-signing certificate) |
| Linux | none |

Publishing to GitHub Releases also needs `GH_TOKEN`.

## Updates

The update check is off: Reactor has no release feed of its own yet (`RELEASE_FEED` in `electron/update.ts`). An installed app does not check for or offer updates.

When the feed is on, an installed app checks at start, asks before it downloads, and asks again before it restarts. `REACTOR_NO_UPDATE=1` turns the check off. macOS updates need a signed build.

## Open items

- Only `build/icon.ico` is missing. Windows uses `build/icon.png` until then.
