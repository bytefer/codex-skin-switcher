# How to Create a Custom Theme

Creating a Codex Skin Switcher theme is mostly an asset-design task: prepare three images, describe them in `theme.json`, and zip the enclosing theme directory. Start from an included package such as `src-tauri/resources/skin-engine/macos/themes/berry-star-candy-town/` so the manifest stays compatible with the current runtime.

## Recommended Image Sizes

Use the following canvas sizes when preparing a standard immersive theme. They match the built-in theme packages and keep the artwork sharp without making the package unnecessarily large.

| Asset | Manifest field | Recommended size | Aspect ratio | Design guidance |
| --- | --- | --- | --- | --- |
| Hero banner | `hero` | 1280 × 380 px | 3.37:1 | Keep the main subject toward the right when copy is left aligned. Leave the left side visually calm for the theme title and actions. |
| Ambient background | `background` | 1672 × 941 px | 16:9 | Use a low-detail, broad composition that can sit behind the Codex interface without reducing text contrast. |
| Portrait card | `portrait` | 1086 × 1448 px | 3:4 | Use a vertical crop with the subject centered or slightly offset. Avoid critical details along the edges. |
| Optional preview | `preview` | 640 × 360 px | 16:9 | Use when you want a dedicated library image. Keep it below 2 MB. |

PNG, JPG, JPEG, WebP, and GIF are accepted. Each primary artwork file must be non-empty and no larger than 16 MB; an optional preview must be no larger than 2 MB. The whole extracted archive must contain at most 256 files and must not exceed 64 MB.

> For imported packages, the theme library uses `preview` when it is present. Its filename does not need to end in `.png`: PNG, JPG, JPEG, WebP, and GIF are supported. When `preview` is absent, the library uses `background`; if neither is available, it falls back to `hero`.

## Package Layout

Create one folder named after the theme ID, then place its manifest and images inside it:

```text
my-custom-theme/
├── theme.json
├── hero.png
├── ambient-background.png
└── portrait-card.png
```

Zip the `my-custom-theme/` directory itself. The archive must contain exactly one `theme.json`.

## Manifest Example

```json
{
  "schemaVersion": 1,
  "id": "my-custom-theme",
  "name": "My Custom Theme",
  "brandSubtitle": "MY CUSTOM THEME",
  "tagline": "A focused new look for Codex",
  "hero": "hero.png",
  "background": "ambient-background.png",
  "portrait": "portrait-card.png",
  "order": 1000,
  "presentation": {
    "profile": "immersive",
    "tone": "dark",
    "copyAlign": "left",
    "copyWidth": 42,
    "heroPosition": "64% center",
    "pagePosition": "64% center",
    "previewPosition": "64% center"
  },
  "colors": {
    "background": "#101827",
    "panel": "#182235",
    "panelAlt": "#24324b",
    "accent": "#7c9cff",
    "accentAlt": "#a1b5ff",
    "secondary": "#58d7c3",
    "highlight": "#f5bf68",
    "text": "#f1f5ff",
    "muted": "#a8b4cc",
    "line": "rgba(241, 245, 255, .16)"
  }
}
```

`schemaVersion` must be `1`. The `id` may contain only lowercase letters, digits, and hyphens. Every asset field must contain a filename in the same directory; nested paths, absolute paths, and `..` are rejected.

## Design Checklist

- Choose `tone: "light"` or `tone: "dark"` to match the contrast of `colors.background`.
- Use `copyAlign: "left"` with a right-weighted hero, or `copyAlign: "right"` with a left-weighted hero.
- Test title and button contrast against both the hero and the ambient background.
- Keep the hero, background, and portrait visually consistent in palette, lighting, and subject matter.
- Import the ZIP through the app, then apply it while the Dream Skin engine is connected to Codex.

For the import procedure, validation rules, and storage locations, see [Importing a Custom Theme](custom-theme-import.md).
