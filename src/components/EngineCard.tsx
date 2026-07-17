import { translate } from "../i18n";
import type { Locale, SkinStatus } from "../types/skin";

type Props = { locale: Locale; status: SkinStatus; action: "install" | "uninstall" | null; onManage: (action: "install" | "uninstall") => void };

export function EngineCard({ locale, status, action, onManage }: Props) {
  const t = (key: "engine" | "engineInstalled" | "engineNotInstalled" | "engineHelp" | "installingEngine" | "uninstallingEngine" | "uninstallEngine" | "installEngine" | "reconnectEngine") => translate(locale, key);
  const currentAction = status.engineConnected ? "uninstall" : "install";
  const label = action === "install" ? t("installingEngine") : action === "uninstall" ? t("uninstallingEngine") : status.engineConnected ? t("uninstallEngine") : status.engineInstalled ? t("reconnectEngine") : t("installEngine");
  return <section className={`engine-card ${status.engineInstalled ? "installed" : ""}`}>
    <div className="engine-icon"><img src="/skin-engine-logo.png" alt="" /></div><div className="engine-copy"><h2>{t("engine")}</h2><p>{status.engineInstalled ? t("engineInstalled") : t("engineNotInstalled")}</p><small>{t("engineHelp")}</small></div>
    <button className={status.engineInstalled ? "remove-engine" : "install-engine"} disabled={action !== null} onClick={() => onManage(currentAction)}>{label}</button>
  </section>;
}
