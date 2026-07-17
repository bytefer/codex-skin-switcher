use crate::skin_core::{
    active_theme, extract_theme_archive, imported_theme_ids, merge_theme_catalogs, port_open,
    read_theme_catalog, replace_dir, theme_preview_asset_path, upsert_theme_catalog_entry,
    write_theme_catalog, EngineState, InstallResult, LocalizedText, SkinStatus, ThemeCatalog,
    ThemeCatalogTheme,
};
use serde_json::Value;
use std::{
    env, fs,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::Manager;

const DEFAULT_PORT: u16 = 9341;
const MAX_THEME_ART_BYTES: u64 = 16 * 1024 * 1024;
const MAX_THEME_PREVIEW_BYTES: u64 = 2 * 1024 * 1024;
const EXPECTED_CODEX_TEAM_ID: &str = "2DC432GLL2";
const SKIN_VERSION: &str = "1.0.0";

struct CodexRuntime {
    bundle: PathBuf,
    executable: PathBuf,
    node: PathBuf,
}

fn home() -> Result<PathBuf, String> {
    env::var_os("HOME")
        .map(PathBuf::from)
        .ok_or_else(|| "Unable to determine the current user directory.".into())
}

fn state_root() -> Result<PathBuf, String> {
    Ok(home()?.join("Library/Application Support/CodexDreamSkinStudio"))
}

fn install_root() -> Result<PathBuf, String> {
    Ok(home()?.join(".codex/codex-dream-skin-studio"))
}

fn state_path() -> Result<PathBuf, String> {
    Ok(state_root()?.join("state.json"))
}

fn read_state() -> Option<EngineState> {
    crate::skin_core::read_state(&state_path().ok()?)
}
fn theme_dir() -> Result<PathBuf, String> {
    Ok(state_root()?.join("theme"))
}

fn themes_root() -> Result<PathBuf, String> {
    Ok(state_root()?.join("themes"))
}

fn theme_catalog_path() -> Result<PathBuf, String> {
    Ok(state_root()?.join("theme-catalog.json"))
}

fn bundled_theme_catalog(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let development =
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources/theme-catalog.json");
    if development.is_file() {
        return Ok(development);
    }
    app.path()
        .resource_dir()
        .map_err(|error| error.to_string())
        .map(|path| path.join("resources/theme-catalog.json"))
}

fn load_theme_catalog(app: &tauri::AppHandle) -> Result<ThemeCatalog, String> {
    let path = theme_catalog_path()?;
    let bundled = read_theme_catalog(&bundled_theme_catalog(app)?)?;
    if !path.is_file() {
        write_theme_catalog(&path, &bundled)?;
    } else {
        let local = read_theme_catalog(&path)?;
        if local.version < bundled.version {
            let merged = merge_theme_catalogs(bundled, local, &imported_theme_ids(&themes_root()?));
            write_theme_catalog(&path, &merged)?;
        }
    }
    read_theme_catalog(&path)
}

fn theme_catalog_entry(source: &Path) -> Result<ThemeCatalogTheme, String> {
    let (id, name) = validate_theme_package(source)?;
    let manifest: Value = serde_json::from_str(
        &fs::read_to_string(source.join("theme.json")).map_err(|error| error.to_string())?,
    )
    .map_err(|_| "Theme manifest is invalid.".to_string())?;
    let subtitle = manifest
        .get("brandSubtitle")
        .and_then(Value::as_str)
        .unwrap_or(&name)
        .to_owned();
    let tagline = manifest
        .get("tagline")
        .and_then(Value::as_str)
        .unwrap_or(&name)
        .to_owned();
    let tone = if manifest
        .get("presentation")
        .and_then(|presentation| presentation.get("tone"))
        .and_then(Value::as_str)
        == Some("dark")
    {
        "dark"
    } else {
        "light"
    };
    let accent = manifest
        .get("colors")
        .and_then(|colors| colors.get("accent"))
        .and_then(Value::as_str)
        .unwrap_or("#007aff")
        .to_owned();
    let order = manifest
        .get("order")
        .and_then(Value::as_u64)
        .and_then(|value| u32::try_from(value).ok())
        .unwrap_or(1000);
    Ok(ThemeCatalogTheme {
        id,
        name: LocalizedText {
            zh_cn: name.clone(),
            en_us: name.clone(),
        },
        subtitle: LocalizedText {
            zh_cn: subtitle.clone(),
            en_us: subtitle,
        },
        tagline: LocalizedText {
            zh_cn: tagline.clone(),
            en_us: tagline,
        },
        tone: tone.into(),
        accent,
        order,
        preview_path: String::new(),
        preview_asset_path: String::new(),
    })
}

fn mark_theme_as_imported(path: &Path) -> Result<(), String> {
    let manifest_path = path.join("theme.json");
    let mut manifest: Value = serde_json::from_str(
        &fs::read_to_string(&manifest_path).map_err(|error| error.to_string())?,
    )
    .map_err(|_| "Theme manifest is invalid.".to_string())?;
    manifest["builtin"] = Value::Bool(false);
    fs::write(
        manifest_path,
        format!(
            "{}\n",
            serde_json::to_string_pretty(&manifest).map_err(|error| error.to_string())?
        ),
    )
    .map_err(|error| error.to_string())
}

fn valid_theme_id(theme_id: &str) -> bool {
    !theme_id.is_empty()
        && theme_id.chars().all(|character| {
            character.is_ascii_lowercase() || character.is_ascii_digit() || character == '-'
        })
}

fn validate_theme_asset(source: &Path, manifest: &Value, key: &str) -> Result<(), String> {
    let Some(asset) = manifest.get(key).and_then(Value::as_str) else {
        return Ok(());
    };
    let asset_path = source.join(asset);
    let maximum_size = if key == "preview" {
        MAX_THEME_PREVIEW_BYTES
    } else {
        MAX_THEME_ART_BYTES
    };
    let supported_extension = Path::new(asset)
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| {
            matches!(
                extension.to_ascii_lowercase().as_str(),
                "png" | "jpg" | "jpeg" | "webp" | "gif"
            )
        });
    if Path::new(asset).file_name().and_then(|name| name.to_str()) != Some(asset)
        || !supported_extension
        || asset_path
            .metadata()
            .map(|metadata| {
                !metadata.is_file() || metadata.len() == 0 || metadata.len() > maximum_size
            })
            .unwrap_or(true)
    {
        return Err(format!(
            "Theme {key} asset must be a supported, non-empty file in the theme package."
        ));
    }
    Ok(())
}

fn validate_theme_package(source: &Path) -> Result<(String, String), String> {
    if !source.is_dir() {
        return Err("Choose a theme package folder, not a file.".into());
    }
    let manifest: Value = serde_json::from_str(
        &fs::read_to_string(source.join("theme.json"))
            .map_err(|_| "The selected folder does not contain theme.json.".to_string())?,
    )
    .map_err(|_| "Theme manifest is invalid.".to_string())?;
    if manifest.get("schemaVersion").and_then(Value::as_u64) != Some(1) {
        return Err("Theme manifest has an unsupported schema version.".into());
    }
    let theme_id = manifest
        .get("id")
        .and_then(Value::as_str)
        .filter(|id| valid_theme_id(id))
        .ok_or_else(|| "Theme manifest has an invalid id.".to_string())?
        .to_owned();
    let primary_key = if manifest.get("backgroundOnly").and_then(Value::as_bool) == Some(true) {
        "background"
    } else {
        "hero"
    };
    if manifest.get(primary_key).and_then(Value::as_str).is_none() {
        return Err("Theme manifest is missing its primary artwork.".into());
    }
    for key in [primary_key, "background", "portrait", "preview"] {
        validate_theme_asset(source, &manifest, key)?;
    }
    let name = manifest
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or(&theme_id)
        .to_owned();
    Ok((theme_id, name))
}

fn bundled_themes(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let development =
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources/skin-engine/macos/themes");
    if development.is_dir() {
        return Ok(development);
    }
    app.path()
        .resource_dir()
        .map_err(|e| e.to_string())
        .map(|path| path.join("resources/skin-engine/macos/themes"))
}

fn bundled_engine(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let development = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources/skin-engine/macos");
    if development.is_dir() {
        return Ok(development);
    }
    app.path()
        .resource_dir()
        .map_err(|e| e.to_string())
        .map(|path| path.join("resources/skin-engine/macos"))
}

fn engine_installed() -> bool {
    install_root()
        .map(|root| {
            let injector = root.join("scripts/injector.mjs");
            injector.is_file()
                && fs::read_to_string(injector)
                    .map(|source| {
                        source.contains(&format!("const SKIN_VERSION = \"{SKIN_VERSION}\""))
                    })
                    .unwrap_or(false)
        })
        .unwrap_or(false)
}

fn engine_injector() -> Result<PathBuf, String> {
    let injector = install_root()?.join("scripts/injector.mjs");
    if injector.is_file() {
        Ok(injector)
    } else {
        Err("No installed Dream Skin engine was found.".into())
    }
}

fn run_checked(mut command: Command, fallback: &str) -> Result<(), String> {
    let output = command
        .output()
        .map_err(|e| format!("Unable to launch the system utility: {e}"))?;
    if output.status.success() {
        return Ok(());
    }
    let message = String::from_utf8_lossy(&output.stderr).trim().to_string();
    Err(if message.is_empty() {
        fallback.into()
    } else {
        message
    })
}

/// Run a short-lived helper without allowing an unresponsive CDP/WebSocket
/// connection to keep the Tauri command (and therefore the UI) pending forever.
fn run_checked_with_timeout(
    mut command: Command,
    fallback: &str,
    timeout: Duration,
) -> Result<(), String> {
    command.stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = command
        .spawn()
        .map_err(|e| format!("Unable to launch the system utility: {e}"))?;
    let deadline = Instant::now() + timeout;

    loop {
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            let output = child.wait_with_output().map_err(|e| e.to_string())?;
            if status.success() {
                return Ok(());
            }
            let message = String::from_utf8_lossy(&output.stderr).trim().to_string();
            return Err(if message.is_empty() {
                fallback.into()
            } else {
                message
            });
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait_with_output();
            return Err(format!(
                "{fallback} (the operation timed out and this injection task was stopped)."
            ));
        }
        thread::sleep(Duration::from_millis(50));
    }
}

fn plist_string(path: &Path, key: &str) -> Option<String> {
    plist::Value::from_file(path)
        .ok()?
        .as_dictionary()?
        .get(key)?
        .as_string()
        .map(str::to_owned)
}

fn discover_codex_runtime() -> Result<CodexRuntime, String> {
    #[cfg(not(target_os = "macos"))]
    return Err("The Dream Skin engine currently supports macOS only.".into());
    #[cfg(target_os = "macos")]
    {
        let mut candidates = vec![
            PathBuf::from("/Applications/ChatGPT.app"),
            PathBuf::from("/Applications/Codex.app"),
        ];
        if let Ok(user_home) = home() {
            candidates.push(user_home.join("Applications/ChatGPT.app"));
            candidates.push(user_home.join("Applications/Codex.app"));
        }
        let bundle = candidates
            .into_iter()
            .find(|path| {
                plist_string(&path.join("Contents/Info.plist"), "CFBundleIdentifier").as_deref()
                    == Some("com.openai.codex")
            })
            .ok_or_else(|| "Official Codex.app (com.openai.codex) was not found.".to_string())?;
        let executable_name =
            plist_string(&bundle.join("Contents/Info.plist"), "CFBundleExecutable")
                .ok_or_else(|| "Codex.app is missing executable information.".to_string())?;
        let executable = bundle.join("Contents/MacOS").join(executable_name);
        let node = bundle.join("Contents/Resources/cua_node/bin/node");
        if !executable.is_file() || !node.is_file() {
            return Err(
                "The signed Codex runtime is incomplete; reinstall the official Codex app.".into(),
            );
        }
        let mut verify = Command::new("/usr/bin/codesign");
        verify.args(["--verify", "--deep", "--strict"]).arg(&bundle);
        run_checked(verify, "Codex.app has an invalid code signature.")?;
        let mut node_verify = Command::new("/usr/bin/codesign");
        node_verify.args(["--verify", "--strict"]).arg(&node);
        run_checked(
            node_verify,
            "Codex's bundled Node.js has an invalid code signature.",
        )?;
        let output = Command::new("/usr/bin/codesign")
            .args(["-dv", "--verbose=4"])
            .arg(&bundle)
            .output()
            .map_err(|e| format!("Unable to inspect the Codex signature: {e}"))?;
        let details = String::from_utf8_lossy(&output.stderr);
        let team = details
            .lines()
            .find_map(|line| line.strip_prefix("TeamIdentifier="));
        if team != Some(EXPECTED_CODEX_TEAM_ID) {
            return Err("The Codex signing team did not match the expected value; its runtime was rejected.".into());
        }
        Ok(CodexRuntime {
            bundle,
            executable,
            node,
        })
    }
}

fn codex_is_running() -> bool {
    ["ChatGPT", "Codex"].into_iter().any(|process_name| {
        Command::new("/usr/bin/pgrep")
            .args(["-x", process_name])
            .status()
            .map(|status| status.success())
            .unwrap_or(false)
    })
}

fn request_restart() -> Result<(), String> {
    let script = r#"display dialog "Codex needs to restart once to enable Dream Skin." buttons {"Cancel", "Restart and apply"} default button "Restart and apply" with title "Codex Skin Switcher""#;
    let accepted = Command::new("/usr/bin/osascript")
        .args(["-e", script])
        .status()
        .map_err(|e| format!("Unable to display the restart confirmation: {e}"))?
        .success();
    if !accepted {
        return Err("Codex restart was cancelled; Dream Skin was not started.".into());
    }
    let _ = Command::new("/usr/bin/osascript")
        .args(["-e", "tell application id \"com.openai.codex\" to quit"])
        .status();
    let deadline = Instant::now() + Duration::from_secs(15);
    while codex_is_running() && Instant::now() < deadline {
        thread::sleep(Duration::from_millis(250));
    }
    if codex_is_running() {
        return Err(
            "Codex did not quit within 15 seconds; it was not force-terminated to avoid data loss."
                .into(),
        );
    }
    Ok(())
}

fn request_restore_restart(runtime: &CodexRuntime) -> Result<bool, String> {
    let script = r#"display dialog "The current theme could not be removed from the running Codex app. Restarting Codex will restore its official interface." buttons {"Restart manually later", "Restart and restore"} default button "Restart and restore" with title "Codex Skin Switcher""#;
    let accepted = Command::new("/usr/bin/osascript")
        .args(["-e", script])
        .status()
        .map_err(|e| format!("Unable to display the restore confirmation: {e}"))?
        .success();
    if !accepted {
        return Ok(false);
    }
    let _ = Command::new("/usr/bin/osascript")
        .args(["-e", "tell application id \"com.openai.codex\" to quit"])
        .status();
    let deadline = Instant::now() + Duration::from_secs(15);
    while codex_is_running() && Instant::now() < deadline {
        thread::sleep(Duration::from_millis(250));
    }
    if codex_is_running() {
        return Err(
            "Codex did not quit within 15 seconds; it was not restarted to avoid data loss.".into(),
        );
    }
    let status = Command::new("/usr/bin/open")
        .args(["-na"])
        .arg(&runtime.bundle)
        .status()
        .map_err(|e| format!("Unable to relaunch Codex: {e}"))?;
    if !status.success() {
        return Err("Unable to relaunch Codex to restore its official interface.".into());
    }
    Ok(true)
}

fn write_state(port: u16, injector_pid: u32, runtime: &CodexRuntime) -> Result<(), String> {
    let root = state_root()?;
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_secs();
    let value = serde_json::json!({
        "schemaVersion": 4, "platform": "darwin",
        "port": port, "injectorPid": injector_pid, "injectorPath": engine_injector()?,
        "nodePath": runtime.node, "codexBundle": runtime.bundle, "codexExe": runtime.executable,
        "themeDir": theme_dir()?, "projectRoot": install_root()?, "createdAtUnix": now
    });
    write_json_private(&root.join("state.json"), &value)
}

fn write_json_private(path: &Path, value: &Value) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| "Invalid file path.".to_string())?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let temporary = path.with_extension(format!("{}.tmp", std::process::id()));
    fs::write(
        &temporary,
        format!(
            "{}\n",
            serde_json::to_string_pretty(value).map_err(|e| e.to_string())?
        ),
    )
    .map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&temporary, fs::Permissions::from_mode(0o600))
            .map_err(|e| e.to_string())?;
    }
    fs::rename(temporary, path).map_err(|e| e.to_string())
}

fn install_builtin_themes(source_root: &Path) -> Result<(), String> {
    let root = state_root()?;
    fs::create_dir_all(root.join("themes")).map_err(|e| e.to_string())?;
    let mut default_theme = None;
    let mut fallback_theme = None;
    for entry in fs::read_dir(source_root).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        if !entry.file_type().map_err(|e| e.to_string())?.is_dir() {
            continue;
        }
        let id = entry.file_name().to_string_lossy().to_string();
        let manifest: Value = serde_json::from_str(
            &fs::read_to_string(entry.path().join("theme.json"))
                .map_err(|e| format!("Theme {id} is missing theme.json: {e}"))?,
        )
        .map_err(|e| format!("Theme {id} has an invalid manifest: {e}"))?;
        if manifest.get("id").and_then(Value::as_str) != Some(&id)
            || manifest.get("builtin").and_then(Value::as_bool) != Some(true)
        {
            return Err(format!("Built-in theme {id} failed validation."));
        }
        if manifest.get("default").and_then(Value::as_bool) == Some(true) {
            default_theme = Some(entry.path());
        } else if fallback_theme
            .as_ref()
            .map(|(fallback_id, _): &(String, PathBuf)| id < *fallback_id)
            .unwrap_or(true)
        {
            fallback_theme = Some((id.clone(), entry.path()));
        }
        let destination = root.join("themes").join(&id);
        let can_replace = !destination.exists()
            || fs::read_to_string(destination.join("theme.json"))
                .ok()
                .and_then(|text| serde_json::from_str::<Value>(&text).ok())
                .and_then(|v| v.get("builtin").and_then(Value::as_bool))
                == Some(true);
        if can_replace {
            replace_dir(&entry.path(), &destination)?;
        }
    }
    let active = root.join("theme");
    if !active.join("theme.json").is_file() {
        let default_theme = default_theme
            .or_else(|| fallback_theme.map(|(_, path)| path))
            .ok_or_else(|| "No built-in theme was found.".to_string())?;
        replace_dir(&default_theme, &active)?;
    }
    Ok(())
}

fn run_injector_at(
    runtime: &CodexRuntime,
    injector: &Path,
    args: &[String],
    fallback: &str,
    timeout: Duration,
) -> Result<(), String> {
    let mut command = Command::new(&runtime.node);
    command.arg(injector);
    command.args(args);
    run_checked_with_timeout(command, fallback, timeout)
}

fn stop_injector(pid: u32) {
    let _ = Command::new("/bin/kill")
        .args(["-TERM", &pid.to_string()])
        .status();
    let deadline = Instant::now() + Duration::from_secs(3);
    while Command::new("/bin/kill")
        .args(["-0", &pid.to_string()])
        .status()
        .map(|status| status.success())
        .unwrap_or(false)
        && Instant::now() < deadline
    {
        thread::sleep(Duration::from_millis(100));
    }
}

fn start_engine(runtime: &CodexRuntime, port: u16) -> Result<(), String> {
    if !port_open(port) {
        if codex_is_running() {
            request_restart()?;
        }
        let status = Command::new("/usr/bin/open")
            .args(["-na"])
            .arg(&runtime.bundle)
            .args([
                "--args",
                "--remote-debugging-address=127.0.0.1",
                &format!("--remote-debugging-port={port}"),
            ])
            .status()
            .map_err(|e| format!("Unable to launch Codex: {e}"))?;
        if !status.success() {
            return Err("Unable to launch Codex in CDP mode.".into());
        }
        let deadline = Instant::now() + Duration::from_secs(45);
        while !port_open(port) && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(350));
        }
        if !port_open(port) {
            return Err("Codex did not open the local CDP port within 45 seconds.".into());
        }
    }
    if let Some(pid) = read_state().and_then(|s| s.injector_pid) {
        // Do not let an old watcher race the new watcher while a theme is
        // being applied. A duplicate injection is particularly costly for
        // large background images and can make Codex appear frozen.
        stop_injector(pid);
    }
    let logs = state_root()?;
    let child = Command::new(&runtime.node)
        .arg(engine_injector()?)
        .args(["--watch", "--port", &port.to_string(), "--theme-dir"])
        .arg(theme_dir()?)
        .stdout(fs::File::create(logs.join("injector.log")).map_err(|e| e.to_string())?)
        .stderr(fs::File::create(logs.join("injector-error.log")).map_err(|e| e.to_string())?)
        .stdin(Stdio::null())
        .spawn()
        .map_err(|e| format!("Unable to launch the injector: {e}"))?;
    thread::sleep(Duration::from_millis(500));
    write_state(port, child.id(), runtime)
}

#[tauri::command]
fn get_skin_status() -> Result<SkinStatus, String> {
    let root = state_root()?;
    let (active_theme_id, active_theme_name) = active_theme(&root.join("theme"));
    let engine_installed = engine_installed();
    let engine_connected = engine_installed
        && read_state()
            .and_then(|state| state.port)
            .map(port_open)
            .unwrap_or(false);
    Ok(SkinStatus {
        engine_installed,
        engine_connected,
        active_theme_id,
        active_theme_name,
    })
}

#[tauri::command]
fn install_engine(app: tauri::AppHandle) -> Result<String, String> {
    let engine = bundled_engine(&app)?;
    let injector = engine.join("scripts/injector.mjs");
    if !injector.is_file() {
        return Err("The bundled Dream Skin runtime resources are incomplete.".into());
    }
    let runtime = discover_codex_runtime()?;
    fs::create_dir_all(state_root()?).map_err(|e| e.to_string())?;
    install_builtin_themes(&bundled_themes(&app)?)?;
    run_injector_at(
        &runtime,
        &injector,
        &[
            "--check-payload".into(),
            "--theme-dir".into(),
            theme_dir()?.display().to_string(),
        ],
        "Theme resource validation failed.",
        Duration::from_secs(15),
    )?;
    replace_dir(&engine, &install_root()?)?;
    start_engine(&runtime, DEFAULT_PORT)?;
    Ok("Dream Skin has been installed and started. The app's Rust code handles installation, theme initialization, and CDP monitoring; only the injection protocol uses Codex's signed Node.js runtime.".into())
}

#[tauri::command]
fn import_theme(app: tauri::AppHandle, source_path: String) -> Result<InstallResult, String> {
    let source = PathBuf::from(source_path);
    let staging = state_root()?.join(format!(
        ".theme-import-{}-{}",
        std::process::id(),
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|error| error.to_string())?
            .as_nanos()
    ));
    let extracted = source.is_file();
    let package = if source.is_dir() {
        source
    } else if source
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| extension.eq_ignore_ascii_case("zip"))
    {
        match extract_theme_archive(&source, &staging) {
            Ok(package) => package,
            Err(error) => {
                let _ = fs::remove_dir_all(&staging);
                return Err(error);
            }
        }
    } else {
        return Err("Choose a ZIP theme package or a theme package folder.".into());
    };
    let result = (|| {
        let theme = theme_catalog_entry(&package)?;
        let theme_id = theme.id.clone();
        let destination = themes_root()?.join(&theme_id);
        replace_dir(&package, &destination)?;
        mark_theme_as_imported(&destination)?;
        let mut catalog = load_theme_catalog(&app)?;
        upsert_theme_catalog_entry(&mut catalog, theme);
        write_theme_catalog(&theme_catalog_path()?, &catalog)?;
        install_theme(app, theme_id)
    })();
    if extracted {
        let _ = fs::remove_dir_all(staging);
    }
    result
}

#[tauri::command]
fn get_theme_catalog(app: tauri::AppHandle) -> Result<ThemeCatalog, String> {
    let mut catalog = load_theme_catalog(&app)?;
    let themes_root = themes_root()?;
    for theme in &mut catalog.themes {
        if theme.preview_path.is_empty() {
            theme.preview_asset_path =
                theme_preview_asset_path(&themes_root, &theme.id).unwrap_or_default();
        }
    }
    Ok(catalog)
}

#[tauri::command]
fn uninstall_engine(app: tauri::AppHandle) -> Result<String, String> {
    let state = read_state();
    let port = state
        .as_ref()
        .and_then(|state| state.port)
        .unwrap_or(DEFAULT_PORT);
    let mut removal_warning = None;
    let mut live_cleanup_succeeded = false;
    if let Some(pid) = state.as_ref().and_then(|state| state.injector_pid) {
        // Stop the watcher first so it cannot reinject while the one-shot
        // cleanup is removing the live DOM and stylesheet.
        stop_injector(pid);
    }
    // A previous partial uninstall can leave live CSS behind after the engine
    // directory is gone, so attempt renderer cleanup whenever the recorded
    // local CDP endpoint is still reachable.
    if port_open(port) {
        // Always use the injector bundled with this app version for removal.
        // The installed copy can be from an older release and may not know
        // how to clean up the current renderer structure.
        let live_cleanup = discover_codex_runtime().and_then(|runtime| {
            let injector = bundled_engine(&app)?.join("scripts/injector.mjs");
            if !injector.is_file() {
                return Err("The bundled Dream Skin uninstall resources are incomplete.".into());
            }
            run_injector_at(
                &runtime,
                &injector,
                &[
                    "--remove".into(),
                    "--port".into(),
                    port.to_string(),
                    "--theme-dir".into(),
                    theme_dir()?.display().to_string(),
                    "--timeout-ms".into(),
                    "6000".into(),
                ],
                "Unable to remove the active skin.",
                Duration::from_secs(10),
            )
        });
        match live_cleanup {
            Ok(()) => live_cleanup_succeeded = true,
            Err(error) => removal_warning = Some(error),
        }
    }
    let _ = fs::remove_file(state_path()?);
    let backup = state_root()?.join("theme-backup.json");
    if backup.exists() {
        let _ = fs::remove_file(backup);
    } // Installation intentionally never changes appearanceTheme.
    let theme_state_root = state_root()?;
    for theme_path in [
        theme_state_root.join("theme"),
        theme_state_root.join("themes"),
    ] {
        if theme_path.exists() {
            fs::remove_dir_all(&theme_path).map_err(|error| {
                format!("Codex was restored, but theme files could not be removed: {error}")
            })?;
        }
    }
    let _ = fs::remove_file(theme_catalog_path()?);
    let root = install_root()?;
    if root.exists() {
        fs::remove_dir_all(root).map_err(|e| {
            format!("Codex was restored, but the engine directory could not be removed: {e}")
        })?;
    }
    let should_offer_restart = !live_cleanup_succeeded && codex_is_running();
    if should_offer_restart {
        match discover_codex_runtime().and_then(|runtime| request_restore_restart(&runtime)) {
            Ok(true) => {
                return Ok("Dream Skin has been uninstalled, and Codex was restarted with its official interface restored.".into());
            }
            Ok(false) => {
                removal_warning.get_or_insert_with(|| {
                    "Codex restart was deferred for manual completion.".into()
                });
            }
            Err(error) => {
                removal_warning.get_or_insert(error);
            }
        }
    }
    if let Some(warning) = removal_warning {
        Ok(format!(
            "Dream Skin has been uninstalled. The current Codex window could not remove the skin immediately ({warning}); restart Codex to restore its official interface."
        ))
    } else {
        Ok("Dream Skin has been stopped and uninstalled; theme files were deleted, and the official Codex.app and its signature were never modified.".into())
    }
}

#[tauri::command]
fn install_theme(app: tauri::AppHandle, theme_id: String) -> Result<InstallResult, String> {
    if !valid_theme_id(&theme_id) {
        return Err("Invalid theme identifier.".into());
    }
    install_builtin_themes(&bundled_themes(&app)?)?;
    let root = state_root()?;
    let source = root.join("themes").join(&theme_id);
    let (validated_id, name) = validate_theme_package(&source)?;
    if validated_id != theme_id {
        return Err("Theme package validation failed.".into());
    }
    replace_dir(&source, &root.join("theme"))?;
    if !engine_installed() {
        return Ok(InstallResult {
            theme_id,
            theme_name: name.clone(),
            applied: false,
            message: format!("“{name}” was installed in the local theme library. Install the Dream Skin engine before applying it."),
        });
    }
    let port = read_state()
        .and_then(|state| state.port)
        .unwrap_or(DEFAULT_PORT);
    if !port_open(port) {
        return Ok(InstallResult {
            theme_id,
            theme_name: name.clone(),
            applied: false,
            message: format!(
                "“{name}” was saved. Dream Skin is not connected to a running Codex instance; start or reinstall the theme engine before applying it."
            ),
        });
    }
    // The running watcher loads its script once. Refresh its installed files
    // and restart it so reapply also picks up injector, CSS, and renderer changes.
    replace_dir(&bundled_engine(&app)?, &install_root()?)?;
    let runtime = discover_codex_runtime()?;
    start_engine(&runtime, port)?;
    Ok(InstallResult {
        theme_id,
        theme_name: name.clone(),
        applied: true,
        message: format!("“{name}” was applied to Codex."),
    })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            get_skin_status,
            get_theme_catalog,
            install_engine,
            uninstall_engine,
            install_theme,
            import_theme
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
