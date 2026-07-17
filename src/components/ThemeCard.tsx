import { translate } from "../i18n";
import type { Locale, Theme } from "../types/skin";

type Props = { theme: Theme; locale: Locale; isActive: boolean; isInstalling: boolean; disabled: boolean; onInstall: (theme: Theme) => void };

export function ThemeCard({ theme, locale, isActive, isInstalling, disabled, onInstall }: Props) {
  const t = (key: "light" | "dark" | "using" | "installing" | "reapply" | "applyTheme") => translate(locale, key);
  return <article className={`theme-card ${theme.tone} ${isActive ? "active" : ""}`} style={{ "--accent": theme.accent } as React.CSSProperties}>
    <div className="preview"><img src={theme.previewPath} alt={`${theme.name[locale]} ${t("light")}`} /><div className="preview-shade" /><span className="tone-label">{t(theme.tone)}</span>{isActive && <span className="using">{t("using")}</span>}</div>
    <div className="theme-info"><div><h3>{theme.name[locale]}</h3><p>{theme.subtitle[locale]}</p></div><span className="swatch" /></div>
    <p className="tagline">{theme.tagline[locale]}</p>
    <button className="install" disabled={disabled} onClick={() => onInstall(theme)}>{isInstalling ? t("installing") : isActive ? t("reapply") : t("applyTheme")}<span>→</span></button>
  </article>;
}
