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

An installed app checks GitHub Releases at start. It asks before it downloads, and again before it restarts. Set `REACTOR_NO_UPDATE=1` to turn the check off. macOS updates need a signed build.

## Open items

- App icon: add `build/icon.icns`, `build/icon.ico`, and `build/icon.png`. The Electron icon ships until then.
