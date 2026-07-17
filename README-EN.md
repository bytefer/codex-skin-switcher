# Codex Skin Switcher

[中文](./README.md)

> A cross-platform tool for managing immersive themes in the Codex desktop app.

Codex Skin Switcher is a theme-management application built with Tauri, React, and Rust. It injects themes into the running Codex desktop app through local loopback CDP, enabling theme installation, switching, and removal without modifying the official app package, `app.asar`, WindowsApps, or code signatures.

> This is not an official OpenAI product. Codex and related trademarks belong to their respective owners.

![codex-thin-switcher](assets/codex-thin-switcher.webp)

## Features

- Cross-platform theme management for macOS and Windows
- Built-in theme library, theme previews, and one-click application
- Independent theme assets for immersive heroes, backgrounds, and portrait cards
- Theme colors, copy, safe areas, and focal positions configurable through `theme.json`
- Install, reconnect, and uninstall the Dream Skin engine
- Uses loopback CDP on `127.0.0.1` without modifying official Codex binaries

## Built-in Themes

Kyoto Cream Soda Night
![kyoto-cream-soda-night](assets/kyoto-cream-soda-night.webp)

Harajuku Peach Parade
![harajuku-peach-parade](assets/harajuku-peach-parade.webp)

Berry Star Candy Town
![berry-star-candy-town](assets/berry-star-candy-town.webp)

Mint Moon Jelly Aquarium
![mint-moon-jelly-aquarium](assets/mint-moon-jelly-aquarium.webp)

Paper Kite Atelier
![paper-kite-atelier](assets/paper-kite-atelier.webp)


macOS and Windows use separate packaged directories while sharing the same theme definitions and visual assets:

- macOS: [`src-tauri/resources/skin-engine/macos/themes/`](./src-tauri/resources/skin-engine/macos/themes/)
- Windows: [`src-tauri/resources/skin-engine/windows/themes/`](./src-tauri/resources/skin-engine/windows/themes/)

## Quick Start

### Prerequisites

- Node.js and pnpm
- Rust stable toolchain
- The Tauri 2 build environment for your platform
- The official Codex desktop app installed

The Windows theme engine validates the official Store package and requires Node.js 22 or later to be available on `PATH`. The macOS theme engine uses the signed Node.js runtime bundled with Codex.app.

### Run in Development

```bash
pnpm install
pnpm tauri dev
```

### Build

```bash
# Production frontend build
pnpm build

# Tauri build for the current platform
pnpm package:test

# macOS-only build
pnpm tauri:macos

# Windows-only build
pnpm tauri:windows
```

## Usage

1. Launch Codex Skin Switcher.
2. Select a theme from the theme library.
3. Install the Dream Skin engine on first use.
4. With Codex running, click **Apply Theme**.
5. To restore the official interface, uninstall the engine in the app and restart Codex when prompted.

To import a custom theme, click **Import theme package** in the theme library and choose a ZIP file. The app safely extracts and validates the package, saves it in the local theme library, and then tries to apply it immediately.

Themes are stored in the local user directory:

| Platform | Theme and engine locations |
| --- | --- |
| macOS | `~/Library/Application Support/CodexDreamSkinStudio/`, `~/.codex/codex-dream-skin-studio/` |
| Windows | `%LOCALAPPDATA%\\CodexDreamSkin\\` |

## Theme Structure

Each theme must include at least the following files:

```text
<theme-id>/
├── theme.json
├── hero.png
├── ambient-background.png
└── portrait-card.png
```

- `hero.png`: a `1280 × 380` hero banner.
- `ambient-background.png`: a `1672 × 941` global ambient background.
- `portrait-card.png`: an `1086 × 1448` portrait card.

`theme.json` defines the theme name, copy, colors, and `presentation` layout parameters. Refer to the configuration of the existing built-in themes for examples.

Zip the complete `<theme-id>/` directory to create an importable package. The ZIP must contain exactly one `theme.json`, and every theme asset must remain inside that theme directory. For example, you can zip and import `src-tauri/resources/skin-engine/macos/themes/berry-star-candy-town/` directly.

## Security Boundaries

- CDP binds only to `127.0.0.1`.
- Does not modify the official Codex installation directory, app signatures, or `app.asar`.
- Does not read or overwrite API keys, base URLs, or model-provider settings.
- Do not run software from untrusted sources locally while a theme is active.

## Acknowledgments

This project is informed by and extends the theming approach and related code from [Fei-Away/Codex-Dream-Skin](https://github.com/Fei-Away/Codex-Dream-Skin). Special thanks to the original project for its work on external Codex themes, local CDP injection, and cross-platform scripting.

This is an independent derivative implementation and does not represent the official position of either the upstream project or OpenAI. When distributing, modifying, or reusing code originating upstream, retain the required copyright and license notices and comply with the upstream repository's license requirements.

## License

This project is open-sourced under the [MIT License](./LICENSE). Code originating upstream remains subject to its original copyright and license notices, which must also be retained upon redistribution.

If you create derivatives, publish, or redistribute this project, retain this project's MIT license, copyright notice, project-source link, and the upstream acknowledgment in this README. When upstream-originating code is involved, also retain its original copyright and license information.

## Contributing

Issues and pull requests for themes, compatibility fixes, and usage feedback are welcome. Before submitting, run at least:

```bash
pnpm build
```

## Disclaimer

This is an unofficial open-source tool provided “as is,” without warranties of any kind, express or implied. By using it, you understand and assume the risks arising from theme injection, third-party software updates, differences in runtime environments, or asset usage. Please comply with the applicable Codex terms and independently verify your rights to use and redistribute theme images, portraits, trademarks, and other materials. The project authors and contributors are not liable for any direct or indirect loss resulting from use of this project.

## QQ Community

Join our QQ group to share usage tips, theme creations, and compatibility feedback. 

![Codex Skin Switcher QQ Group](assets/qq-group.jpg)
