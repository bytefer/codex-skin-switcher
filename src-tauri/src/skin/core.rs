//! Platform-neutral, synchronous primitives used by the native platform adapters.
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::{HashMap, HashSet},
    fs,
    fs::File,
    io,
    net::{Ipv4Addr, SocketAddrV4, TcpStream},
    path::{Path, PathBuf},
    time::Duration,
};

const MAX_THEME_ARCHIVE_FILES: usize = 256;
const MAX_THEME_ARCHIVE_BYTES: u64 = 64 * 1024 * 1024;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkinStatus {
    pub engine_installed: bool,
    pub engine_connected: bool,
    pub active_theme_id: Option<String>,
    pub active_theme_name: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallResult {
    pub theme_id: String,
    pub theme_name: String,
    pub applied: bool,
    pub message: String,
}

#[derive(Clone, Deserialize, Serialize)]
pub struct LocalizedText {
    #[serde(rename = "zh-CN")]
    pub zh_cn: String,
    #[serde(rename = "en-US")]
    pub en_us: String,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ThemeCatalogTheme {
    pub id: String,
    pub name: LocalizedText,
    pub subtitle: LocalizedText,
    pub tagline: LocalizedText,
    pub tone: String,
    pub accent: String,
    pub order: u32,
    pub preview_path: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub preview_asset_path: String,
}

#[derive(Deserialize, Serialize)]
pub struct ThemeCatalog {
    pub version: u32,
    pub themes: Vec<ThemeCatalogTheme>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineState {
    #[serde(default)]
    pub port: Option<u16>,
    #[serde(default)]
    pub injector_pid: Option<u32>,
    #[serde(default)]
    #[cfg_attr(not(target_os = "windows"), allow(dead_code))]
    pub active_theme_id: Option<String>,
    #[serde(default)]
    #[cfg_attr(not(target_os = "windows"), allow(dead_code))]
    pub browser_id: Option<String>,
}

pub fn read_json(path: &Path) -> Option<Value> {
    fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
}

pub fn read_theme_catalog(path: &Path) -> Result<ThemeCatalog, String> {
    serde_json::from_str(&fs::read_to_string(path).map_err(|error| error.to_string())?)
        .map_err(|error| format!("Theme catalog is invalid: {error}"))
}

pub fn write_theme_catalog(path: &Path, catalog: &ThemeCatalog) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| "Theme catalog path is invalid.".to_string())?;
    fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    fs::write(
        path,
        format!(
            "{}\n",
            serde_json::to_string_pretty(catalog).map_err(|error| error.to_string())?
        ),
    )
    .map_err(|error| error.to_string())
}

pub fn upsert_theme_catalog_entry(catalog: &mut ThemeCatalog, theme: ThemeCatalogTheme) {
    if let Some(existing) = catalog.themes.iter_mut().find(|entry| entry.id == theme.id) {
        *existing = theme;
    } else {
        catalog.themes.push(theme);
    }
    catalog.themes.sort_by(|left, right| {
        left.order
            .cmp(&right.order)
            .then_with(|| left.id.cmp(&right.id))
    });
}

pub fn merge_theme_catalogs(
    bundled: ThemeCatalog,
    local: ThemeCatalog,
    imported_theme_ids: &HashSet<String>,
) -> ThemeCatalog {
    let mut local_themes = local
        .themes
        .into_iter()
        .map(|theme| (theme.id.clone(), theme))
        .collect::<HashMap<_, _>>();
    let bundled_ids = bundled
        .themes
        .iter()
        .map(|theme| theme.id.clone())
        .collect::<HashSet<_>>();
    let mut themes = bundled
        .themes
        .into_iter()
        .map(|theme| {
            if imported_theme_ids.contains(&theme.id) {
                local_themes.remove(&theme.id).unwrap_or(theme)
            } else {
                local_themes.remove(&theme.id);
                theme
            }
        })
        .collect::<Vec<_>>();
    themes.extend(
        local_themes
            .into_iter()
            .filter_map(|(id, theme)| (!bundled_ids.contains(&id)).then_some(theme)),
    );
    themes.sort_by(|left, right| {
        left.order
            .cmp(&right.order)
            .then_with(|| left.id.cmp(&right.id))
    });
    ThemeCatalog {
        version: bundled.version,
        themes,
    }
}

pub fn imported_theme_ids(themes_root: &Path) -> HashSet<String> {
    let Ok(entries) = fs::read_dir(themes_root) else {
        return HashSet::new();
    };
    entries
        .filter_map(Result::ok)
        .filter_map(|entry| {
            entry
                .file_type()
                .ok()
                .filter(|file_type| file_type.is_dir())
                .and_then(|_| read_json(&entry.path().join("theme.json")))
                .filter(|manifest| manifest.get("builtin").and_then(Value::as_bool) == Some(false))
                .and_then(|manifest| {
                    manifest
                        .get("id")
                        .and_then(Value::as_str)
                        .map(str::to_owned)
                })
        })
        .collect()
}

pub fn theme_preview_asset_path(themes_root: &Path, theme_id: &str) -> Option<String> {
    let theme_root = themes_root.join(theme_id);
    let manifest = read_json(&theme_root.join("theme.json"))?;
    for key in ["preview", "background", "hero"] {
        let Some(asset) = manifest.get(key).and_then(Value::as_str) else {
            continue;
        };
        let asset_path = Path::new(asset);
        let supported_extension = asset_path
            .extension()
            .and_then(|extension| extension.to_str())
            .is_some_and(|extension| {
                matches!(
                    extension.to_ascii_lowercase().as_str(),
                    "png" | "jpg" | "jpeg" | "webp" | "gif"
                )
            });
        if asset_path.file_name().and_then(|name| name.to_str()) == Some(asset)
            && supported_extension
        {
            let candidate = theme_root.join(asset);
            if candidate.is_file() {
                return Some(candidate.display().to_string());
            }
        }
    }
    None
}

pub fn active_theme(path: &Path) -> (Option<String>, Option<String>) {
    let manifest = read_json(&path.join("theme.json"));
    (
        manifest
            .as_ref()
            .and_then(|v| v.get("id"))
            .and_then(Value::as_str)
            .map(str::to_owned),
        manifest
            .as_ref()
            .and_then(|v| v.get("name"))
            .and_then(Value::as_str)
            .map(str::to_owned),
    )
}

pub fn copy_dir(source: &Path, destination: &Path) -> Result<(), String> {
    fs::create_dir_all(destination).map_err(|e| e.to_string())?;
    for entry in fs::read_dir(source).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let target = destination.join(entry.file_name());
        if entry.file_type().map_err(|e| e.to_string())?.is_dir() {
            copy_dir(&entry.path(), &target)?;
        } else {
            fs::copy(entry.path(), target).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

/// Replace a tree using sibling directories, restoring the previous tree if activation fails.
pub fn replace_dir(source: &Path, destination: &Path) -> Result<(), String> {
    let temporary = destination.with_extension(format!("new-{}", std::process::id()));
    let previous = destination.with_extension(format!("previous-{}", std::process::id()));
    if temporary.exists() {
        fs::remove_dir_all(&temporary).map_err(|e| e.to_string())?;
    }
    copy_dir(source, &temporary)?;
    if destination.exists() {
        if previous.exists() {
            fs::remove_dir_all(&previous).map_err(|e| e.to_string())?;
        }
        fs::rename(destination, &previous).map_err(|e| e.to_string())?;
    }
    if let Err(error) = fs::rename(&temporary, destination) {
        if previous.exists() {
            let _ = fs::rename(&previous, destination);
        }
        return Err(error.to_string());
    }
    if previous.exists() {
        fs::remove_dir_all(previous).map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub fn port_open(port: u16) -> bool {
    TcpStream::connect_timeout(
        &SocketAddrV4::new(Ipv4Addr::LOCALHOST, port).into(),
        Duration::from_millis(250),
    )
    .is_ok()
}

pub fn read_state(path: &Path) -> Option<EngineState> {
    fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
}

pub fn extract_theme_archive(archive_path: &Path, destination: &Path) -> Result<PathBuf, String> {
    let file = File::open(archive_path).map_err(|error| error.to_string())?;
    let mut archive = zip::ZipArchive::new(file)
        .map_err(|_| "The selected file is not a valid ZIP theme package.".to_string())?;
    if archive.len() > MAX_THEME_ARCHIVE_FILES {
        return Err("The theme package contains too many files.".into());
    }

    let mut package_roots = HashSet::new();
    let mut uncompressed_bytes = 0_u64;
    for index in 0..archive.len() {
        let entry = archive.by_index(index).map_err(|error| error.to_string())?;
        let path = entry
            .enclosed_name()
            .ok_or_else(|| "The ZIP theme package contains an unsafe path.".to_string())?;
        if entry.unix_mode().map(|mode| mode & 0o170000 == 0o120000) == Some(true) {
            return Err("The ZIP theme package must not contain symbolic links.".into());
        }
        if !entry.is_dir() {
            uncompressed_bytes = uncompressed_bytes.saturating_add(entry.size());
            if uncompressed_bytes > MAX_THEME_ARCHIVE_BYTES {
                return Err("The uncompressed theme package is too large.".into());
            }
        }
        if path.file_name().and_then(|name| name.to_str()) == Some("theme.json") {
            package_roots.insert(path.parent().unwrap_or_else(|| Path::new("")).to_path_buf());
        }
    }
    if package_roots.len() != 1 {
        return Err("The ZIP theme package must contain exactly one theme.json file.".into());
    }
    let package_root = package_roots
        .into_iter()
        .next()
        .ok_or_else(|| "The ZIP theme package is missing theme.json.".to_string())?;

    if destination.exists() {
        fs::remove_dir_all(destination).map_err(|error| error.to_string())?;
    }
    fs::create_dir_all(destination).map_err(|error| error.to_string())?;
    for index in 0..archive.len() {
        let mut entry = archive.by_index(index).map_err(|error| error.to_string())?;
        let path = entry
            .enclosed_name()
            .ok_or_else(|| "The ZIP theme package contains an unsafe path.".to_string())?;
        let output = destination.join(path);
        if entry.is_dir() {
            fs::create_dir_all(output).map_err(|error| error.to_string())?;
            continue;
        }
        let parent = output
            .parent()
            .ok_or_else(|| "The ZIP theme package contains an invalid file path.".to_string())?;
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        let mut output_file = File::create(output).map_err(|error| error.to_string())?;
        io::copy(&mut entry, &mut output_file).map_err(|error| error.to_string())?;
    }
    let package = destination.join(package_root);
    if !package.is_dir() {
        return Err("The ZIP theme package root is invalid.".into());
    }
    Ok(package)
}

#[cfg(test)]
mod tests {
    use super::{
        extract_theme_archive, merge_theme_catalogs, theme_preview_asset_path, LocalizedText,
        ThemeCatalog, ThemeCatalogTheme,
    };
    use std::{
        collections::HashSet,
        fs,
        fs::File,
        io::Write,
        path::PathBuf,
        time::{SystemTime, UNIX_EPOCH},
    };
    use zip::{write::SimpleFileOptions, ZipWriter};

    fn temporary_path(label: &str) -> PathBuf {
        std::env::temp_dir().join(format!(
            "codex-skin-switcher-{label}-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .expect("clock should be after the Unix epoch")
                .as_nanos()
        ))
    }

    fn catalog_theme(id: &str, name: &str, order: u32) -> ThemeCatalogTheme {
        ThemeCatalogTheme {
            id: id.into(),
            name: LocalizedText {
                zh_cn: name.into(),
                en_us: name.into(),
            },
            subtitle: LocalizedText {
                zh_cn: name.into(),
                en_us: name.into(),
            },
            tagline: LocalizedText {
                zh_cn: name.into(),
                en_us: name.into(),
            },
            tone: "light".into(),
            accent: "#000000".into(),
            order,
            preview_path: String::new(),
            preview_asset_path: String::new(),
        }
    }

    #[test]
    fn extracts_a_single_root_theme_package() {
        let archive_path = temporary_path("archive").with_extension("zip");
        let destination = temporary_path("extract");
        let archive_file = File::create(&archive_path).expect("archive should be created");
        let mut writer = ZipWriter::new(archive_file);
        let options = SimpleFileOptions::default();
        writer
            .start_file("berry/theme.json", options)
            .expect("theme manifest should be added");
        writer
            .write_all(br#"{"id":"berry","hero":"hero.png"}"#)
            .expect("theme manifest should be written");
        writer
            .start_file("berry/hero.png", options)
            .expect("hero should be added");
        writer.write_all(b"image").expect("hero should be written");
        writer.finish().expect("archive should be finalized");

        let package = extract_theme_archive(&archive_path, &destination)
            .expect("theme package should be extracted");
        assert_eq!(package, destination.join("berry"));
        assert!(package.join("theme.json").is_file());
        assert!(package.join("hero.png").is_file());

        let _ = fs::remove_file(archive_path);
        let _ = fs::remove_dir_all(destination);
    }

    #[test]
    fn uses_background_as_preview_when_preview_is_missing() {
        let themes_root = temporary_path("preview-fallback");
        let theme_root = themes_root.join("custom-theme");
        fs::create_dir_all(&theme_root).expect("theme directory should be created");
        fs::write(
            theme_root.join("theme.json"),
            br#"{"id":"custom-theme","background":"ambient-background.webp","hero":"hero.png"}"#,
        )
        .expect("theme manifest should be written");
        fs::write(theme_root.join("ambient-background.webp"), b"image")
            .expect("background should be written");
        fs::write(theme_root.join("hero.png"), b"image").expect("hero should be written");

        assert_eq!(
            theme_preview_asset_path(&themes_root, "custom-theme"),
            Some(
                theme_root
                    .join("ambient-background.webp")
                    .display()
                    .to_string()
            )
        );

        let _ = fs::remove_dir_all(themes_root);
    }

    #[test]
    fn accepts_a_gif_preview_before_the_background_fallback() {
        let themes_root = temporary_path("preview-format");
        let theme_root = themes_root.join("custom-theme");
        fs::create_dir_all(&theme_root).expect("theme directory should be created");
        fs::write(
            theme_root.join("theme.json"),
            br#"{"id":"custom-theme","preview":"preview.gif","background":"ambient-background.jpg"}"#,
        )
        .expect("theme manifest should be written");
        fs::write(theme_root.join("preview.gif"), b"image").expect("preview should be written");
        fs::write(theme_root.join("ambient-background.jpg"), b"image")
            .expect("background should be written");

        assert_eq!(
            theme_preview_asset_path(&themes_root, "custom-theme"),
            Some(theme_root.join("preview.gif").display().to_string())
        );

        let _ = fs::remove_dir_all(themes_root);
    }

    #[test]
    fn migrates_builtins_without_removing_imported_themes() {
        let bundled = ThemeCatalog {
            version: 2,
            themes: vec![
                catalog_theme("builtin-theme", "Bundled", 100),
                catalog_theme("new-builtin", "New", 200),
            ],
        };
        let local = ThemeCatalog {
            version: 1,
            themes: vec![
                catalog_theme("builtin-theme", "Imported override", 100),
                catalog_theme("custom-theme", "Custom", 1000),
            ],
        };
        let imported = HashSet::from(["builtin-theme".to_string()]);

        let merged = merge_theme_catalogs(bundled, local, &imported);

        assert_eq!(merged.version, 2);
        assert_eq!(merged.themes.len(), 3);
        assert_eq!(merged.themes[0].name.en_us, "Imported override");
        assert!(merged.themes.iter().any(|theme| theme.id == "new-builtin"));
        assert!(merged.themes.iter().any(|theme| theme.id == "custom-theme"));
    }
}
