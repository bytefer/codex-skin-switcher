import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import type { Theme, ThemeCatalog } from "../types/skin";

export async function loadThemeCatalog(): Promise<ThemeCatalog> {
  const catalog = await invoke<ThemeCatalog>("get_theme_catalog");
  return {
    ...catalog,
    themes: catalog.themes
      .map(({ previewAssetPath, ...theme }) => ({
        ...theme,
        previewPath: previewAssetPath ? convertFileSrc(previewAssetPath) : theme.previewPath,
      }))
      .sort((left, right) => left.order - right.order),
  };
}

export function getThemeById(themes: Theme[], themeId: string | null): Theme | undefined {
  return themes.find((theme) => theme.id === themeId);
}
