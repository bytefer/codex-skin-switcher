//! Windows implementation. This module deliberately owns Store-package discovery,
//! Windows paths and CDP startup; macOS code must not leak platform assumptions here.
use crate::skin_core::{
    extract_theme_archive, imported_theme_ids, merge_theme_catalogs, port_open,
    read_state as read_engine_state, read_theme_catalog, replace_dir, theme_preview_asset_path,
    upsert_theme_catalog_entry, write_theme_catalog, EngineState, InstallResult, LocalizedText,
    SkinStatus, ThemeCatalog, ThemeCatalogTheme,
};
use serde::Deserialize;
use serde_json::Value;
use std::{
    env, fs,
    net::{Ipv4Addr, SocketAddrV4, TcpStream},
    path::{Path, PathBuf},
    process::{Command, Output, Stdio},
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::Manager;

const DEFAULT_PORT: u16 = 9335;
const MAX_THEME_ART_BYTES: u64 = 16 * 1024 * 1024;
const MAX_THEME_PREVIEW_BYTES: u64 = 2 * 1024 * 1024;

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct AppxPackage {
    install_location: String,
    package_full_name: String,
    package_family_name: String,
    application_id: String,
    signature_kind: String,
    is_development_mode: bool,
}
struct CodexInstall {
    executable: PathBuf,
    app_user_model_id: String,
}
struct Runtime {
    exe: PathBuf,
    node: PathBuf,
    browser_id: String,
}

fn local_app_data() -> Result<PathBuf, String> {
    env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .ok_or_else(|| "Unable to determine LOCALAPPDATA.".into())
}
fn root() -> Result<PathBuf, String> {
    Ok(local_app_data()?.join("CodexDreamSkin"))
}
fn engine() -> Result<PathBuf, String> {
    Ok(root()?.join("engine"))
}
fn state_path() -> Result<PathBuf, String> {
    Ok(root()?.join("state.json"))
}
fn read_state() -> Option<EngineState> {
    read_engine_state(&state_path().ok()?)
}
fn themes_root() -> Result<PathBuf, String> {
    Ok(root()?.join("themes"))
}

fn theme_catalog_path() -> Result<PathBuf, String> {
    Ok(root()?.join("theme-catalog.json"))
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
    if manifest.get("hero").and_then(Value::as_str).is_none() {
        return Err("Theme manifest is missing its hero artwork.".into());
    }
    for key in ["hero", "background", "portrait", "preview"] {
        validate_theme_asset(source, &manifest, key)?;
    }
    let name = manifest
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or(&theme_id)
        .to_owned();
    Ok((theme_id, name))
}
fn bundled(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dev = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources/skin-engine/windows");
    if dev.is_dir() {
        return Ok(dev);
    }
    app.path()
        .resource_dir()
        .map_err(|e| e.to_string())
        .map(|p| p.join("resources/skin-engine/windows"))
}
fn node_path() -> Result<PathBuf, String> {
    let out = Command::new("node.exe")
        .args(["-p", "process.execPath"])
        .output()
        .map_err(|_| {
            "Node.js 22 or later is required (node.exe was not found on PATH).".to_string()
        })?;
    if !out.status.success() {
        return Err("Unable to validate Node.js.".into());
    };
    let node = PathBuf::from(String::from_utf8_lossy(&out.stdout).trim());
    let major = Command::new(&node)
        .args(["-p", "process.versions.node.split('.')[0]"])
        .output()
        .map_err(|e| e.to_string())?;
    if String::from_utf8_lossy(&major.stdout)
        .trim()
        .parse::<u32>()
        .unwrap_or(0)
        < 22
    {
        return Err("Node.js 22 or later is required.".into());
    };
    Ok(node)
}
fn valid_package_token(value: &str) -> bool {
    !value.is_empty()
        && value
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || "._-".contains(character))
}

fn codex_install() -> Result<CodexInstall, String> {
    let script = r#"
$package = Get-AppxPackage -Name OpenAI.Codex -ErrorAction SilentlyContinue | Sort-Object Version -Descending | Select-Object -First 1
if ($null -eq $package) { exit 3 }
$application = @((Get-AppxPackageManifest -Package $package).Package.Applications.Application | Where-Object {
  "$($_.Executable)".Replace('/', '\') -ieq 'app\ChatGPT.exe'
}) | Select-Object -First 1
if ($null -eq $application) { exit 4 }
[pscustomobject]@{
  InstallLocation = "$($package.InstallLocation)"
  PackageFullName = "$($package.PackageFullName)"
  PackageFamilyName = "$($package.PackageFamilyName)"
  ApplicationId = "$($application.Id)"
  SignatureKind = "$($package.SignatureKind)"
  IsDevelopmentMode = [bool]$package.IsDevelopmentMode
} | ConvertTo-Json -Compress
"#;
    let out = Command::new("powershell.exe")
        .args(["-NoProfile", "-Command", script])
        .output()
        .map_err(|e| format!("Unable to query the Codex Store package: {e}"))?;
    if !out.status.success() {
        return Err("The official OpenAI.Codex Store package is not installed for this Windows user or its application entry could not be validated.".into());
    }
    let p: AppxPackage = serde_json::from_slice(&out.stdout)
        .map_err(|_| "No valid official OpenAI.Codex Store package was found.".to_string())?;
    let exe = PathBuf::from(p.install_location).join("app/ChatGPT.exe");
    if p.signature_kind != "Store"
        || p.is_development_mode
        || p.package_full_name.is_empty()
        || !valid_package_token(&p.package_family_name)
        || !valid_package_token(&p.application_id)
        || !exe.is_file()
    {
        return Err("The Codex Store package identity or installation files are invalid.".into());
    }
    Ok(CodexInstall {
        executable: exe,
        app_user_model_id: format!("{}!{}", p.package_family_name, p.application_id),
    })
}

fn codex_exe() -> Result<PathBuf, String> {
    Ok(codex_install()?.executable)
}

fn activate_codex(install: &CodexInstall, port: u16) -> Result<(), String> {
    let script = r#"
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
namespace CodexSkinSwitcher {
  [ComImport, Guid("2e941141-7f97-4756-ba1d-9decde894a3d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  internal interface IApplicationActivationManager {
    [PreserveSig] int ActivateApplication(
      [MarshalAs(UnmanagedType.LPWStr)] string appUserModelId,
      [MarshalAs(UnmanagedType.LPWStr)] string arguments,
      uint options,
      out uint processId);
  }
  [ComImport, Guid("45ba127d-10a8-46ea-8ab7-56ea9078943c")]
  internal class ApplicationActivationManager {}
  public static class PackageLauncher {
    public static uint Launch(string appUserModelId, string arguments) {
      var manager = (IApplicationActivationManager)new ApplicationActivationManager();
      try {
        uint processId;
        Marshal.ThrowExceptionForHR(manager.ActivateApplication(appUserModelId, arguments, 0, out processId));
        return processId;
      } finally {
        if (Marshal.IsComObject(manager)) Marshal.FinalReleaseComObject(manager);
      }
    }
  }
}
'@
$processId = [CodexSkinSwitcher.PackageLauncher]::Launch($env:CODEX_SKIN_AUMID, $env:CODEX_SKIN_ARGUMENTS)
if ($processId -le 0) { exit 5 }
"#;
    let arguments = format!("--remote-debugging-address=127.0.0.1 --remote-debugging-port={port}");
    let output = Command::new("powershell.exe")
        .args(["-NoProfile", "-NonInteractive", "-Command", script])
        .env("CODEX_SKIN_AUMID", &install.app_user_model_id)
        .env("CODEX_SKIN_ARGUMENTS", arguments)
        .output()
        .map_err(|error| format!("Unable to activate the Codex Store package: {error}"))?;
    if output.status.success() {
        Ok(())
    } else {
        let detail = String::from_utf8_lossy(&output.stderr).trim().to_string();
        Err(if detail.is_empty() {
            "Windows could not activate the official Codex Store package.".into()
        } else {
            detail
        })
    }
}
fn browser_id(port: u16) -> Option<String> {
    let mut s = TcpStream::connect_timeout(
        &SocketAddrV4::new(Ipv4Addr::LOCALHOST, port).into(),
        Duration::from_secs(1),
    )
    .ok()?;
    use std::io::{Read, Write};
    s.write_all(b"GET /json/version HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n")
        .ok()?;
    let mut r = String::new();
    s.read_to_string(&mut r).ok()?;
    let body = r.split("\r\n\r\n").nth(1)?;
    let version: Value = serde_json::from_str(body).ok()?;
    let url = version.get("webSocketDebuggerUrl")?.as_str()?;
    url.rsplit('/')
        .next()
        .filter(|v| {
            v.chars()
                .all(|c| c.is_ascii_alphanumeric() || "._-".contains(c))
        })
        .map(str::to_owned)
}
fn runtime(port: u16) -> Result<Runtime, String> {
    let exe = codex_install()?.executable;
    let node = node_path()?;
    let browser_id =
        browser_id(port).ok_or_else(|| "The Codex CDP port is not ready.".to_string())?;
    Ok(Runtime {
        exe,
        node,
        browser_id,
    })
}

fn codex_is_running() -> bool {
    Command::new("powershell.exe")
        .args([
            "-NoProfile",
            "-Command",
            "if (Get-Process -Name ChatGPT -ErrorAction SilentlyContinue) { exit 0 } else { exit 1 }",
        ])
        .status()
        .map(|status| status.success())
        .unwrap_or(false)
}

fn request_restart() -> Result<(), String> {
    let script = "Add-Type -AssemblyName PresentationFramework; $answer = [System.Windows.MessageBox]::Show('Codex needs to restart once to enable Dream Skin.', 'Codex Skin Switcher', [System.Windows.MessageBoxButton]::YesNo, [System.Windows.MessageBoxImage]::Warning); if ($answer -eq [System.Windows.MessageBoxResult]::Yes) { exit 0 } else { exit 1 }";
    let accepted = Command::new("powershell.exe")
        .args(["-NoProfile", "-Command", script])
        .status()
        .map_err(|error| format!("Unable to display the restart confirmation: {error}"))?
        .success();
    if accepted {
        Ok(())
    } else {
        Err("Codex restart was cancelled; Dream Skin was not started.".into())
    }
}

fn close_codex_for_restart() -> Result<(), String> {
    let script = "Get-Process -Name ChatGPT -ErrorAction SilentlyContinue | ForEach-Object { if ($_.MainWindowHandle -ne 0) { [void]$_.CloseMainWindow() } }";
    Command::new("powershell.exe")
        .args(["-NoProfile", "-Command", script])
        .status()
        .map_err(|error| format!("Unable to request that Codex quit: {error}"))?;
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

fn start(port: u16) -> Result<Runtime, String> {
    let install = codex_install()?;
    if !port_open(port) {
        if codex_is_running() {
            request_restart()?;
            close_codex_for_restart()?;
        }
        activate_codex(&install, port)?;
        let end = Instant::now() + Duration::from_secs(45);
        while !port_open(port) && Instant::now() < end {
            thread::sleep(Duration::from_millis(400));
        }
        if !port_open(port) {
            return Err("Codex did not open the local CDP port within 45 seconds.".into());
        }
    }
    runtime(port)
}
fn injector() -> Result<PathBuf, String> {
    let p = engine()?.join("scripts/injector.mjs");
    if p.is_file() {
        Ok(p)
    } else {
        Err("The Windows Dream Skin engine is not installed.".into())
    }
}

/// CDP helpers are external processes. Bound their lifetime so a broken
/// WebSocket cannot leave the Tauri action in a permanently pending state.
fn command_output_with_timeout(
    mut command: Command,
    fallback: &str,
    timeout: Duration,
) -> Result<Output, String> {
    command.stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = command
        .spawn()
        .map_err(|error| format!("{fallback}：{error}"))?;
    let deadline = Instant::now() + timeout;
    loop {
        if child
            .try_wait()
            .map_err(|error| error.to_string())?
            .is_some()
        {
            return child.wait_with_output().map_err(|error| error.to_string());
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

fn validate_bundled_payload(source: &Path) -> Result<(), String> {
    let injector = source.join("scripts/injector.mjs");
    if !injector.is_file() {
        return Err("The Windows Dream Skin injector resources are incomplete.".into());
    }
    let mut command = Command::new(node_path()?);
    command.arg(injector).arg("--check-payload");
    let output = command_output_with_timeout(
        command,
        "Windows theme resource validation failed",
        Duration::from_secs(15),
    )?;
    if output.status.success() {
        return Ok(());
    }
    let detail = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let detail = if detail.is_empty() {
        String::from_utf8_lossy(&output.stdout).trim().to_string()
    } else {
        detail
    };
    Err(if detail.is_empty() {
        "Windows theme resource validation failed.".into()
    } else {
        detail
    })
}

fn install_builtin_themes(source_root: &Path) -> Result<(), String> {
    let destination_root = themes_root()?;
    fs::create_dir_all(&destination_root).map_err(|error| error.to_string())?;
    for entry in fs::read_dir(source_root).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        if !entry
            .file_type()
            .map_err(|error| error.to_string())?
            .is_dir()
        {
            continue;
        }
        let id = entry.file_name().to_string_lossy().to_string();
        if id.is_empty()
            || !id.chars().all(|character| {
                character.is_ascii_lowercase() || character.is_ascii_digit() || character == '-'
            })
        {
            return Err(format!("Invalid Windows built-in theme identifier: {id}"));
        }
        let manifest: Value = serde_json::from_str(
            &fs::read_to_string(entry.path().join("theme.json"))
                .map_err(|error| format!("Theme {id} is missing theme.json: {error}"))?,
        )
        .map_err(|error| format!("Theme {id} has an invalid manifest: {error}"))?;
        if manifest.get("id").and_then(Value::as_str) != Some(id.as_str())
            || manifest.get("builtin").and_then(Value::as_bool) != Some(true)
        {
            return Err(format!("Windows built-in theme {id} failed validation."));
        }
        let destination = destination_root.join(&id);
        let can_replace = !destination.exists()
            || fs::read_to_string(destination.join("theme.json"))
                .ok()
                .and_then(|text| serde_json::from_str::<Value>(&text).ok())
                .and_then(|value| value.get("builtin").and_then(Value::as_bool))
                == Some(true);
        if can_replace {
            replace_dir(&entry.path(), &destination)?;
        }
    }
    Ok(())
}

fn sync_theme_library(engine_root: &Path) -> Result<(), String> {
    let library = themes_root()?;
    if !library.is_dir() {
        return Ok(());
    }
    for entry in fs::read_dir(&library).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        if !entry
            .file_type()
            .map_err(|error| error.to_string())?
            .is_dir()
        {
            continue;
        }
        let (theme_id, _) = validate_theme_package(&entry.path())?;
        replace_dir(&entry.path(), &engine_root.join("themes").join(theme_id))?;
    }
    Ok(())
}

fn launch_injector(r: &Runtime, port: u16, theme_id: Option<&str>) -> Result<u32, String> {
    let port_text = port.to_string();
    let mut command = Command::new(&r.node);
    command.arg(injector()?);
    command.args([
        "--watch",
        "--port",
        &port_text,
        "--browser-id",
        &r.browser_id,
    ]);
    if let Some(theme_id) = theme_id {
        command.args(["--theme-id", theme_id]);
    }
    let child = command
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Unable to launch the injector: {e}"))?;
    let state = serde_json::json!({"schemaVersion":3,"platform":"windows","port":port,"injectorPid":child.id(),"browserId":r.browser_id,"activeThemeId":theme_id,"nodePath":r.node,"codexExe":r.exe,"injectorPath":injector()?});
    fs::create_dir_all(root()?).map_err(|e| e.to_string())?;
    fs::write(
        state_path()?,
        serde_json::to_vec_pretty(&state).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    Ok(child.id())
}

fn set_active_theme_id(theme_id: &str) -> Result<(), String> {
    let path = state_path()?;
    let mut state: Value = serde_json::from_str(
        &fs::read_to_string(&path).map_err(|_| {
            "Windows Dream Skin is missing its engine state. Reinstall the engine before applying a theme."
                .to_string()
        })?,
    )
    .map_err(|_| "Windows Dream Skin engine state is invalid. Reinstall the engine before applying a theme.".to_string())?;
    let object = state
        .as_object_mut()
        .ok_or_else(|| "Windows Dream Skin engine state is invalid. Reinstall the engine before applying a theme.".to_string())?;
    object.insert("activeThemeId".into(), Value::String(theme_id.into()));
    let temporary = path.with_extension(format!("new-{}", std::process::id()));
    let previous = path.with_extension(format!("previous-{}", std::process::id()));
    if temporary.exists() {
        fs::remove_file(&temporary).map_err(|error| error.to_string())?;
    }
    if previous.exists() {
        fs::remove_file(&previous).map_err(|error| error.to_string())?;
    }
    fs::write(
        &temporary,
        format!(
            "{}\n",
            serde_json::to_string_pretty(&state).map_err(|error| error.to_string())?
        ),
    )
    .map_err(|error| error.to_string())?;
    fs::rename(&path, &previous).map_err(|error| error.to_string())?;
    if let Err(error) = fs::rename(&temporary, &path) {
        let _ = fs::rename(&previous, &path);
        return Err(error.to_string());
    }
    fs::remove_file(previous).map_err(|error| error.to_string())
}

#[tauri::command]
fn get_skin_status() -> Result<SkinStatus, String> {
    let selected_id = read_state().and_then(|state| state.active_theme_id);
    let selected_name = selected_id.as_ref().and_then(|id| {
        fs::read_to_string(themes_root().ok()?.join(id).join("theme.json"))
            .ok()
            .and_then(|text| serde_json::from_str::<Value>(&text).ok())
            .and_then(|manifest| {
                manifest
                    .get("name")
                    .and_then(Value::as_str)
                    .map(str::to_owned)
            })
    });
    let engine_installed = injector().is_ok();
    let engine_connected = engine_installed
        && read_state()
            .and_then(|state| state.port)
            .and_then(|port| browser_id(port).map(|_| port))
            .is_some();
    Ok(SkinStatus {
        engine_installed,
        engine_connected,
        active_theme_id: selected_id,
        active_theme_name: selected_name,
    })
}
#[tauri::command]
fn install_engine(app: tauri::AppHandle) -> Result<String, String> {
    let source = bundled(&app)?;
    validate_bundled_payload(&source)?;
    install_builtin_themes(&source.join("themes"))?;
    let destination = engine()?;
    replace_dir(&source, &destination)?;
    sync_theme_library(&destination)?;
    let r = start(DEFAULT_PORT)?;
    launch_injector(&r, DEFAULT_PORT, None)?;
    Ok("Windows Dream Skin has been installed and started; the official Store package and local loopback CDP were verified.".into())
}
#[tauri::command]
fn uninstall_engine() -> Result<String, String> {
    let state = read_state();
    let port = state
        .as_ref()
        .and_then(|value| value.port)
        .unwrap_or(DEFAULT_PORT);
    let mut removal_warning = None;
    if port_open(port) && injector().is_ok() {
        // A stale browser identity should not prevent the local engine from
        // being removed. The live style is transient and disappears after a
        // Codex restart once the watcher and engine have been removed.
        let live_cleanup = (|| -> Result<(), String> {
            let browser = state
                .as_ref()
                .and_then(|value| value.browser_id.clone())
                .or_else(|| browser_id(port))
                .ok_or_else(|| "Unable to validate the running Codex CDP session.".to_string())?;
            let mut command = Command::new(node_path()?);
            command.arg(injector()?);
            command.args([
                "--remove",
                "--port",
                &port.to_string(),
                "--browser-id",
                &browser,
                "--timeout-ms",
                "6000",
            ]);
            let output = command_output_with_timeout(
                command,
                "Unable to remove the active Windows skin",
                Duration::from_secs(10),
            )?;
            if output.status.success() {
                return Ok(());
            }
            let detail = String::from_utf8_lossy(&output.stderr).trim().to_string();
            Err(if detail.is_empty() {
                "Unable to remove the active Windows skin.".into()
            } else {
                detail
            })
        })();
        if let Err(error) = live_cleanup {
            removal_warning = Some(error);
        }
    }
    if let Some(p) = state.and_then(|s| s.injector_pid) {
        let _ = Command::new("taskkill.exe")
            .args(["/PID", &p.to_string(), "/T", "/F"])
            .status();
    }
    let _ = fs::remove_file(state_path()?);
    if engine()?.exists() {
        fs::remove_dir_all(engine()?).map_err(|e| e.to_string())?
    };
    let theme_library = themes_root()?;
    if theme_library.exists() {
        fs::remove_dir_all(theme_library).map_err(|e| e.to_string())?;
    }
    let _ = fs::remove_file(theme_catalog_path()?);
    if let Some(warning) = removal_warning {
        Ok(format!(
            "Windows Dream Skin has been uninstalled. The current Codex window could not remove the skin immediately ({warning}); restart Codex to restore its official interface."
        ))
    } else {
        Ok("Windows Dream Skin has been uninstalled and theme files were deleted; the official Store package was not modified.".into())
    }
}
#[tauri::command]
fn install_theme(app: tauri::AppHandle, theme_id: String) -> Result<InstallResult, String> {
    if !valid_theme_id(&theme_id) {
        return Err("Invalid theme identifier.".into());
    };
    let source = themes_root()?.join(&theme_id);
    if !source.is_dir() {
        // Seed a missing built-in pack on first use. Once the library exists,
        // avoid recopying every large built-in artwork pack for each switch.
        install_builtin_themes(&bundled(&app)?.join("themes"))?;
    }
    let (validated_id, name) = validate_theme_package(&source)?;
    if validated_id != theme_id {
        return Err("Theme package validation failed.".into());
    }
    if injector().is_err() {
        return Ok(InstallResult {
            theme_id,
            theme_name: name.clone(),
            applied: false,
            message: format!(
                "“{name}” was saved in the local theme library. Install the Windows Dream Skin engine before applying it."
            ),
        });
    }
    let state = read_state();
    let port = state
        .as_ref()
        .and_then(|value| value.port)
        .unwrap_or(DEFAULT_PORT);
    if !port_open(port) {
        return Ok(InstallResult {
            theme_id,
            theme_name: name.clone(),
            applied: false,
            message: format!(
                "“{name}” was saved. Windows Dream Skin is not connected to a running Codex instance; reconnect the theme engine before applying it."
            ),
        });
    }
    let _runtime = match runtime(port) {
        Ok(runtime) => runtime,
        Err(_) => {
            return Ok(InstallResult {
                theme_id,
                theme_name: name.clone(),
                applied: false,
                message: format!(
                    "“{name}” was saved. The local CDP endpoint is not a ready Codex session; reconnect the theme engine before applying it."
                ),
            });
        }
    };
    // The watcher reads this state and reinjects the selected pack in-place.
    // Avoid copying every artwork file and restarting the watcher for every
    // selection: both operations can make the desktop command appear frozen on
    // Windows while large PNG assets are being replaced.
    set_active_theme_id(&theme_id)?;
    Ok(InstallResult {
        theme_id,
        theme_name: name.clone(),
        applied: true,
        message: format!("“{name}” is being applied to Codex."),
    })
}

#[tauri::command]
fn import_theme(app: tauri::AppHandle, source_path: String) -> Result<InstallResult, String> {
    let source = PathBuf::from(source_path);
    let staging = root()?.join(format!(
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
        .expect("error running Windows app");
}
