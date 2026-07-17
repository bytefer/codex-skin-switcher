import { useEffect, useState } from "react";
import "./App.css";
import { Hero } from "./components/Hero";
import { ThemeLibrary } from "./components/ThemeLibrary";
import { detectLocale } from "./i18n";
import { useSkinManager } from "./hooks/useSkinManager";
import { getThemeById, loadThemeCatalog } from "./services/themeCatalog";
import type { Locale, Theme } from "./types/skin";

function App() {
  const [locale, setLocale] = useState<Locale>(detectLocale);
  const [themes, setThemes] = useState<Theme[]>([]);
  const [selectedThemeId, setSelectedThemeId] = useState<string | null>(null);
  const skin = useSkinManager(locale);

  useEffect(() => {
    let mounted = true;
    void loadThemeCatalog().then((catalog) => { if (mounted) setThemes(catalog.themes); });
    return () => { mounted = false; };
  }, [skin.catalogRevision]);

  useEffect(() => {
    if (!selectedThemeId && themes.length) setSelectedThemeId(skin.status.activeThemeId ?? themes[0].id);
  }, [selectedThemeId, skin.status.activeThemeId, themes]);

  useEffect(() => {
    if (skin.importedThemeId && getThemeById(themes, skin.importedThemeId)) setSelectedThemeId(skin.importedThemeId);
  }, [skin.importedThemeId, themes]);

  const selectedTheme = getThemeById(themes, selectedThemeId) ?? themes[0];

  return <main className="app-shell">
    <Hero locale={locale} onLocaleChange={setLocale} status={skin.status} theme={selectedTheme} isInstalling={skin.installingThemeId === selectedTheme?.id} engineAction={skin.engineAction} onApply={() => selectedTheme && skin.installTheme(selectedTheme)} onManage={skin.manageEngine} />
    <ThemeLibrary locale={locale} themes={themes} notice={skin.notice} activeThemeId={skin.status.activeThemeId} selectedThemeId={selectedTheme?.id ?? null} disabled={skin.installingThemeId !== null || skin.engineAction !== null || skin.importingTheme} isImporting={skin.importingTheme} onSelect={setSelectedThemeId} onImport={skin.importTheme} />
  </main>;
}

export default App;
