export type Locale = "zh-CN" | "en-US";

export type ThemeTone = "light" | "dark";

export type LocalizedText = Record<Locale, string>;

export type Theme = {
  id: string;
  name: LocalizedText;
  subtitle: LocalizedText;
  tagline: LocalizedText;
  tone: ThemeTone;
  accent: string;
  order: number;
  previewPath: string;
  previewAssetPath?: string;
};

export type ThemeCatalog = {
  version: number;
  themes: Theme[];
};

export type SkinStatus = {
  engineInstalled: boolean;
  engineConnected: boolean;
  activeThemeId: string | null;
  activeThemeName: string | null;
};

export type InstallResult = {
  themeId: string;
  themeName: string;
  applied: boolean;
  message: string;
};
