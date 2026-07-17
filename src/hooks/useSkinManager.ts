import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { useCallback, useEffect, useRef, useState } from "react";
import { translate, type MessageKey } from "../i18n";
import type { InstallResult, Locale, SkinStatus, Theme } from "../types/skin";

const emptyStatus: SkinStatus = { engineInstalled: false, engineConnected: false, activeThemeId: null, activeThemeName: null };

export function useSkinManager(locale: Locale) {
  const t = useCallback((key: MessageKey, values?: Record<string, string | number>) => translate(locale, key, values), [locale]);
  const [status, setStatus] = useState<SkinStatus>(emptyStatus);
  const [installingThemeId, setInstallingThemeId] = useState<string | null>(null);
  const [engineAction, setEngineAction] = useState<"install" | "uninstall" | null>(null);
  const [importingTheme, setImportingTheme] = useState(false);
  const [catalogRevision, setCatalogRevision] = useState(0);
  const [importedThemeId, setImportedThemeId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  // Native operations touch the same state directories and injector process.
  // Keep them mutually exclusive even before React has rendered disabled buttons.
  const operationInFlight = useRef<"theme" | "engine" | null>(null);

  const refreshStatus = useCallback(async () => {
    try { setStatus(await invoke<SkinStatus>("get_skin_status")); }
    catch { /* Keep the existing UI state when the local status is temporarily unavailable. */ }
  }, []);

  useEffect(() => { void refreshStatus(); }, [refreshStatus]);

  const installTheme = useCallback(async (theme: Theme) => {
    if (operationInFlight.current) return;
    operationInFlight.current = "theme";
    setInstallingThemeId(theme.id);
    try {
      const result = await invoke<InstallResult>("install_theme", { themeId: theme.id });
      setNotice(result.message);
      await refreshStatus();
    } catch (error) { setNotice(t("installFailed", { error: String(error) })); }
    finally {
      setInstallingThemeId(null);
      operationInFlight.current = null;
    }
  }, [refreshStatus, t]);

  const manageEngine = useCallback(async (action: "install" | "uninstall") => {
    if (operationInFlight.current) return;
    if (action === "uninstall" && !window.confirm(t("confirmUninstall"))) return;
    operationInFlight.current = "engine";
    setEngineAction(action);
    try {
      setNotice(await invoke<string>(action === "install" ? "install_engine" : "uninstall_engine"));
      await refreshStatus();
      // A successful uninstall is authoritative. Keep the primary action in the
      // install state even if the following filesystem status read races cleanup.
      if (action === "uninstall") {
        setStatus((current) => ({ ...current, engineInstalled: false, engineConnected: false }));
      }
    } catch (error) { setNotice(t("engineActionFailed", { action: t(action), error: String(error) })); }
    finally {
      setEngineAction(null);
      operationInFlight.current = null;
    }
  }, [refreshStatus, t]);

  const importTheme = useCallback(async () => {
    if (operationInFlight.current) return;
    operationInFlight.current = "theme";
    setImportingTheme(true);
    let selectedThemePackage = false;
    try {
      const sourcePath = await open({
        directory: false,
        multiple: false,
        title: t("chooseThemePackage"),
        filters: [{ name: "ZIP", extensions: ["zip"] }],
      });
      if (!sourcePath || Array.isArray(sourcePath)) return;
      selectedThemePackage = true;
      const result = await invoke<InstallResult>("import_theme", { sourcePath });
      setNotice(result.message);
      setImportedThemeId(result.themeId);
      await refreshStatus();
    } catch (error) { setNotice(t("installFailed", { error: String(error) })); }
    finally {
      if (selectedThemePackage) setCatalogRevision((revision) => revision + 1);
      setImportingTheme(false);
      operationInFlight.current = null;
    }
  }, [refreshStatus, t]);

  return { status, notice, installingThemeId, engineAction, importingTheme, catalogRevision, importedThemeId, installTheme, importTheme, manageEngine };
}
