# Importing a Custom Theme

Codex Skin Switcher imports custom themes from ZIP archives. After validation, it extracts the package into the local theme library, updates the Tauri-side theme catalog JSON, and refreshes the theme list. When the engine is available, it also attempts to apply the imported theme immediately.

## Import Steps

1. Click **Import theme package** in the theme library.
2. Select a `.zip` file.
3. Wait while the app validates, extracts, and stores the package.
4. On a successful import, the new theme appears in the library and is selected automatically. You can select it later and click **Apply theme** again at any time.

The theme files and catalog entry are written before the app attempts to apply the theme. If the engine is unavailable, Codex is disconnected, or immediate application fails, the app still reloads the catalog so the saved theme is available in the library. Connect or install the engine, then select the theme and click **Apply theme**.

## ZIP Package Layout

The archive must contain exactly one `theme.json`. A single theme directory at the archive root is the recommended layout:

```text
my-custom-theme.zip
└── my-custom-theme/
    ├── theme.json
    ├── hero.png
    ├── ambient-background.png
    └── portrait-card.png
```

Zip the complete theme directory. For example, `src-tauri/resources/skin-engine/macos/themes/berry-star-candy-town/` is an included theme package that can be used as both a reference and an importable ZIP source.

## Minimal `theme.json`

```json
{
  "schemaVersion": 1,
  "id": "my-custom-theme",
  "name": "My Custom Theme",
  "brandSubtitle": "MY CUSTOM THEME",
  "tagline": "A custom look for Codex",
  "hero": "hero.png",
  "background": "ambient-background.png",
  "portrait": "portrait-card.png",
  "order": 1000,
  "presentation": {
    "profile": "immersive",
    "tone": "light",
    "copyAlign": "left",
    "copyWidth": 42,
    "heroPosition": "64% center",
    "pagePosition": "64% center",
    "previewPosition": "64% center"
  },
  "colors": {
    "background": "#fff6f1",
    "panel": "#fffdfb",
    "panelAlt": "#fffdfb",
    "accent": "#f17e89",
    "accentAlt": "#c84e68",
    "secondary": "#75aee2",
    "highlight": "#f4bf65",
    "text": "#643d53",
    "muted": "#967082",
    "line": "rgba(100, 61, 83, .15)"
  }
}
```

The `id` must contain only lowercase letters, digits, and hyphens. Keeping it equal to the ZIP theme directory name is recommended. Asset fields may reference only filenames inside the theme directory; absolute paths, `..`, and nested paths are rejected. Supported image formats are PNG, JPG, JPEG, WebP, and GIF.

## Validation and Storage

The importer rejects:

- non-ZIP files, invalid ZIP files, and archives containing more than one `theme.json`;
- path traversal and symbolic links;
- archives with more than 256 files or more than 64 MB after extraction;
- unsupported manifest schemas, invalid theme IDs, missing primary artwork, or assets outside the theme directory;
- empty images, artwork larger than 16 MB, and preview images larger than 2 MB.

Themes and their catalog JSON are stored in the current user's data directory:

| Platform | Location |
| --- | --- |
| macOS | `~/Library/Application Support/CodexDreamSkinStudio/` |
| Windows | `%LOCALAPPDATA%\\CodexDreamSkin\\` |

`theme-catalog.json` is the single source for the frontend theme list. If it is deleted, the app recreates it from the bundled catalog on the next read, so imported themes are no longer listed. To back up or migrate custom themes, copy both the `themes/` directory and `theme-catalog.json`.
