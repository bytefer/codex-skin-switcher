import type { Locale } from "./types/skin";

const messages = {
  "zh-CN": {
    engineReady: "主题引擎已就绪", engineRequired: "需先安装主题引擎", libraryEyebrow: "主题库 · {count} 套内置主题",
    heroTitle: "给 Codex 换一层\n恰到好处的氛围。", currentTheme: "当前主题", noTheme: "尚未应用",
    applyHint: "点击任意主题即可热应用", installHint: "主题会先安装；安装引擎后即可应用", engine: "主题引擎",
    engineInstalled: "已安装 · 使用本机回环 CDP 注入，不修改 Codex.app 或签名。", engineNotInstalled: "一键安装会验证官方 Codex 签名并准备主题运行环境。",
    engineHelp: "无需管理员密码；卸载时 macOS 可能请求允许控制 Codex，以安全恢复官方外观。", installingEngine: "正在连接…", uninstallingEngine: "正在卸载…", uninstallEngine: "卸载并恢复 Codex", installEngine: "一键安装引擎", reconnectEngine: "重新连接引擎", engineDisconnected: "主题引擎未连接",
    themes: "内置主题", all: "全部", light: "明亮", dark: "暗色", applyTheme: "应用主题", reapply: "重新应用", installing: "正在应用…", using: "正在使用",
    installFailed: "安装失败：{error}", engineActionFailed: "{action}失败：{error}", install: "安装", uninstall: "卸载", importTheme: "导入主题包", importingTheme: "正在导入主题包…", chooseThemePackage: "选择 ZIP 格式的主题包",
    confirmUninstall: "这会停止主题注入、卸载本机主题引擎并删除主题文件；若无法实时恢复，Codex 会请求重启以恢复官方界面。确定要继续吗？", language: "语言", themePreview: "主题预览",
  },
  "en-US": {
    engineReady: "Theme engine ready", engineRequired: "Theme engine required", libraryEyebrow: "THEME LIBRARY · {count} BUILT-INS",
    heroTitle: "Give Codex a layer of\nexactly the right atmosphere.", currentTheme: "CURRENT THEME", noTheme: "Not applied yet",
    applyHint: "Select any theme to apply it live", installHint: "Themes will install first; install the engine to apply them", engine: "Theme Engine",
    engineInstalled: "Installed · uses local loopback CDP injection without modifying Codex.app or its signature.", engineNotInstalled: "One click verifies the official Codex signature and prepares the runtime.",
    engineHelp: "No administrator password is needed. On macOS, uninstall may request permission to control Codex to restore its official appearance.", installingEngine: "Connecting…", uninstallingEngine: "Uninstalling…", uninstallEngine: "Uninstall & restore Codex", installEngine: "Install engine", reconnectEngine: "Reconnect engine", engineDisconnected: "Theme engine disconnected",
    themes: "Built-in themes", all: "All", light: "Light", dark: "Dark", applyTheme: "Apply theme", reapply: "Reapply", installing: "Applying…", using: "In use",
    installFailed: "Installation failed: {error}", engineActionFailed: "{action} failed: {error}", install: "Installation", uninstall: "Uninstall", importTheme: "Import theme package", importingTheme: "Importing theme package…", chooseThemePackage: "Choose a ZIP theme package", confirmUninstall: "This will stop theme injection, uninstall the local theme engine, and delete theme files. If live restoration is unavailable, Codex will ask to restart and restore its official interface. Continue?", language: "Language", themePreview: "theme preview",
  },
} as const;

export type MessageKey = keyof typeof messages["zh-CN"];

export function detectLocale(): Locale {
  return navigator.language.toLowerCase().startsWith("zh") ? "zh-CN" : "en-US";
}

export function translate(locale: Locale, key: MessageKey, values: Record<string, string | number> = {}): string {
  return messages[locale][key].replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? ""));
}
