# Agent Contribution Guide

This document defines the operating rules for AI coding agents and automated contributors working in Codex Skin Switcher. Read it before changing source code, theme assets, packaging configuration, or documentation.

## Project at a glance

Codex Skin Switcher is a desktop theme manager built with **Tauri 2**, **React 19**, **TypeScript**, and **Rust**. It applies visual themes to a locally running Codex desktop app through loopback Chrome DevTools Protocol (CDP).

The project supports macOS and Windows only. Its central safety promise is non-negotiable: theme functionality must use `127.0.0.1` CDP and must never modify the official Codex application bundle, `app.asar`, WindowsApps installation, or code signatures.

## Repository map

| Path | Responsibility |
| --- | --- |
| `src/` | React UI, client-side state, localization, and theme catalog loading |
| `src/components/` | Presentation components for the application shell, theme library, and engine controls |
| `src/hooks/useSkinManager.ts` | UI orchestration for Tauri commands; serializes engine and theme operations |
| `src/i18n.ts` | All interface strings for `zh-CN` and `en-US` |
| `src-tauri/resources/theme-catalog.json` | Packaged catalog metadata and preview paths for built-in themes |
| `src-tauri/src/skin/core.rs` | Platform-neutral filesystem, state, and loopback-port helpers |
| `src-tauri/src/skin/macos.rs` | macOS runtime discovery, signature checks, CDP lifecycle, and Tauri commands |
| `src-tauri/src/skin/windows.rs` | Windows Store-package validation, CDP lifecycle, and Tauri commands |
| `src-tauri/resources/skin-engine/` | Packaged injection engine, CSS, renderer code, and per-platform theme payloads |
| `scripts/check-skin-versions.mjs` | Verifies the shared skin-version contract across Rust and injector assets |

## Setup and required checks

Use pnpm for JavaScript and TypeScript work.

```bash
pnpm install
pnpm build
```

`pnpm build` runs the skin-version contract check, strict TypeScript checking, and the Vite production build. Run it for every change that affects tracked source, theme metadata, injection resources, or build configuration.

Use the smallest relevant additional validation:

```bash
# Validate only the shared Rust/injector version contract
pnpm check:skin-versions

# Run the desktop application in development
pnpm tauri dev

# Build a debug package for the current platform
pnpm package:test

# Build a platform-specific package
pnpm tauri:macos
pnpm tauri:windows
```

For Rust changes, also run the applicable commands from `src-tauri/` when the local toolchain is available:

```bash
cargo fmt --check
cargo check
```

Do not claim platform-runtime verification unless the relevant platform and official Codex desktop app were actually available. Report the exact checks run and any checks that could not be run.

## Implementation conventions

### Frontend

- Use TypeScript with the repository's strict compiler settings; do not suppress type errors with `any` or broad casts.
- Keep user-visible copy in `src/i18n.ts`. Add matching `zh-CN` and `en-US` entries and preserve the same placeholders in both locales.
- Keep Tauri command payload names aligned with the Rust command signatures. For example, Rust `theme_id` is called from the frontend as `{ themeId }`.
- Route native actions through `useSkinManager`. Preserve its mutual-exclusion behavior so concurrent UI interactions cannot race on engine state, theme directories, or injector processes.
- Prefer small, focused components. Keep visual styling in `src/App.css` unless a component-specific stylesheet is deliberately introduced and consistently used.

### Rust and native behavior

- Put cross-platform primitives in `src-tauri/src/skin/core.rs`; keep macOS-only and Windows-only assumptions inside their respective modules.
- Treat filesystem replacement and injector lifecycle as failure-prone operations. Preserve atomic/rollback behavior such as `replace_dir`, bounded child-process timeouts, and graceful cleanup.
- Validate externally derived paths, theme IDs, package identity, and process state before using them. Theme IDs must remain lowercase ASCII letters, digits, and hyphens.
- Keep CDP listening and all HTTP/WebSocket access on `127.0.0.1`. Do not add remote debugging exposure, network telemetry, credential collection, or broad process termination.
- Do not weaken macOS code-signature/team verification or Windows Store-package validation. Do not alter the official Codex installation as an implementation shortcut.
- Preserve a safe restore path: stopping/uninstalling the engine must not leave a persistent modification in Codex, and a failed live cleanup must clearly guide the user to restart Codex.

### Engine resources and versioning

- The macOS and Windows engines are separately packaged. Update only the platform-specific files required by the change, but keep shared behavior intentionally equivalent.
- `SKIN_VERSION` must match in all of these locations:
  - `src-tauri/src/skin/macos.rs`
  - `src-tauri/resources/skin-engine/macos/scripts/injector.mjs`
  - `src-tauri/resources/skin-engine/windows/scripts/injector.mjs`
- Keep the Windows renderer version placeholder (`__DREAM_SKIN_VERSION_JSON__`) and its injector substitution intact. `pnpm check:skin-versions` enforces this contract.
- Treat injected JavaScript and CSS as security-sensitive. Keep selectors defensive, injection idempotent, cleanup complete, and CDP calls bounded by timeouts.

## Theme changes

Each built-in theme uses the same ID across all related locations:

```text
src-tauri/resources/theme-catalog.json
public/themes/builtin/<theme-id>/preview.jpg
src-tauri/resources/skin-engine/macos/themes/<theme-id>/
src-tauri/resources/skin-engine/windows/themes/<theme-id>/
```

Each platform theme directory must include:

```text
<theme-id>/
├── theme.json
├── hero.png
├── ambient-background.png
└── portrait-card.png
```

When adding or changing a theme:

1. Use a lowercase, hyphenated ID and keep it identical in the catalog, preview path, and both platform packages.
2. Update localized name, subtitle, and tagline in `src-tauri/resources/theme-catalog.json`; keep `order`, `tone`, and `accent` coherent with the visual design.
3. Keep the two `theme.json` files and required image assets in sync unless platform-specific behavior is explicitly required and documented.
4. Verify that the manifest's `id` matches its directory name and that built-in themes preserve the required `builtin` field. Exactly one default built-in theme should be retained unless the native default-selection behavior is changed in the same patch.
5. Do not commit copyrighted or personally identifiable artwork without a documented right to use and redistribute it.

## Documentation and change scope

- Keep `README.md` (Chinese) and `README-EN.md` (English) consistent when installation, security, platform support, commands, or theme structure changes.
- Keep documentation links relative and verify that linked files exist.
- Avoid unrelated reformatting, dependency upgrades, generated `dist/` updates, or broad refactors in a focused fix.
- Do not commit generated `dist/`, `src-tauri/target/`, `src-tauri/.tauri/`, or `src-tauri/gen/schemas/` output; these paths are ignored by Git.
- Never commit secrets, user state, runtime logs, locally installed engines, or platform build output.

## Suggested delivery checklist

Before handing off work, confirm the following as applicable:

- [ ] The change is limited to the requested scope and preserves existing user changes.
- [ ] Frontend strings are present in both supported locales.
- [ ] Both platform resource trees and the catalog remain consistent for theme changes.
- [ ] The local-only CDP and no-modification safety boundaries remain intact.
- [ ] `pnpm build` passes, or the reason it could not be run is reported.
- [ ] Rust formatting and checking were run for Rust changes when available.
- [ ] The final handoff lists changed files, validation performed, and any remaining platform-specific verification.
