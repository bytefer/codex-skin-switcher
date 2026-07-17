import { translate } from "../i18n";
import { LanguageMenu } from "./AppHeader";
import type { Locale, SkinStatus, Theme } from "../types/skin";

type Props = { locale: Locale; onLocaleChange: (locale: Locale) => void; status: SkinStatus; theme?: Theme; isInstalling: boolean; engineAction: "install" | "uninstall" | null; onApply: () => void; onManage: (action: "install" | "uninstall") => void };

export function Hero({ locale, onLocaleChange, status, theme, isInstalling, engineAction, onApply, onManage }: Props) {
  const t = (key: "noTheme" | "applyTheme" | "reapply" | "installing" | "installEngine" | "reconnectEngine" | "uninstallEngine" | "installingEngine" | "uninstallingEngine" | "engineReady" | "engineDisconnected" | "themePreview") => translate(locale, key);
  const engineLabel = engineAction === "install" ? t("installingEngine") : engineAction === "uninstall" ? t("uninstallingEngine") : status.engineConnected ? t("uninstallEngine") : status.engineInstalled ? t("reconnectEngine") : t("installEngine");
  const primaryLabel = isInstalling ? t("installing") : status.activeThemeId === theme?.id ? t("reapply") : t("applyTheme");
  return <section className={`feature-theme ${theme?.tone ?? "light"}`}>
    {theme?.previewPath ? <img className="feature-art" src={theme.previewPath} alt={`${theme.name[locale]} ${t("themePreview")}`} /> : <div className="feature-art" style={{ background: `linear-gradient(135deg, ${theme?.accent ?? "#007aff"}, #101827)` }} />}
    <div className="feature-overlay" />
    <div className="feature-content">
      <div className="feature-utility">
        {status.engineInstalled && <div className="feature-status"><span className={`status-dot ${status.engineConnected ? "ready" : ""}`} />{status.engineConnected ? t("engineReady") : t("engineDisconnected")}</div>}
        <LanguageMenu locale={locale} onLocaleChange={onLocaleChange} />
      </div>
      <div className="feature-copy"><p>{theme?.subtitle[locale] ?? "CODEX SKIN SWITCHER"}</p><h1>{theme?.name[locale] ?? t("noTheme")}</h1><span>{theme?.tagline[locale]}</span></div>
      <div className="feature-actions"><button className="primary-action" disabled={!theme || !status.engineConnected || isInstalling || engineAction !== null} onClick={onApply}>{primaryLabel}</button><button className="engine-action" disabled={engineAction !== null || isInstalling} onClick={() => onManage(status.engineConnected ? "uninstall" : "install")}>{engineLabel}</button></div>
    </div>
  </section>;
}
