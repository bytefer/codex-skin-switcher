import { translate } from "../i18n";
import type { Locale, Theme } from "../types/skin";

type Props = { locale: Locale; themes: Theme[]; notice: string; activeThemeId: string | null; selectedThemeId: string | null; disabled?: boolean; isImporting?: boolean; onSelect: (id: string) => void; onImport: () => void };

export function ThemeLibrary({ locale, themes, notice, activeThemeId, selectedThemeId, disabled = false, isImporting = false, onSelect, onImport }: Props) {
  const t = (key: "themes" | "using" | "importTheme" | "importingTheme") => translate(locale, key);
  return <section className="theme-library" aria-label={t("themes")}>
    <div className="library-head"><div><h2>{t("themes")}</h2><p aria-live="polite">{notice}</p></div><button className="import-theme" type="button" disabled={disabled} onClick={onImport}>{isImporting ? t("importingTheme") : t("importTheme")}</button></div>
    <div className="theme-strip">{themes.map((theme) => <button type="button" disabled={disabled} className={`theme-choice ${selectedThemeId === theme.id ? "selected" : ""}`} key={theme.id} onClick={() => onSelect(theme.id)} aria-pressed={selectedThemeId === theme.id}><span className="choice-art">{theme.previewPath ? <img src={theme.previewPath} alt="" /> : <span className="theme-placeholder" style={{ background: `linear-gradient(135deg, ${theme.accent}, #101827)` }} />}{activeThemeId === theme.id && <i>{t("using")}</i>}</span><span>{theme.name[locale]}</span></button>)}</div>
  </section>;
}
