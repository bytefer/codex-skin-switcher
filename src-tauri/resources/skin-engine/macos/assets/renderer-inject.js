((cssText, artDataUrl, backgroundDataUrl, portraitDataUrl, themeConfig, themeCatalog) => {
  const STATE_KEY = "__CODEX_DREAM_SKIN_STATE__";
  const DISABLED_KEY = "__CODEX_DREAM_SKIN_DISABLED__";
  const STYLE_ID = "codex-dream-skin-style";
  const CHROME_ID = "codex-dream-skin-chrome";
  const VERSION = __DREAM_SKIN_VERSION_JSON__;
  const theme = themeConfig && typeof themeConfig === "object" ? themeConfig : {};
  const root = document.documentElement;
  const previous = window[STATE_KEY];
  previous?.cleanup?.();
  window[DISABLED_KEY] = false;

  const objectUrlFromData = (dataUrl) => {
    try {
      const comma = typeof dataUrl === "string" ? dataUrl.indexOf(",") : -1;
      if (comma <= 0) return null;
      const mime = /^data:([^;,]+)/.exec(dataUrl)?.[1] || "image/png";
      const binary = atob(dataUrl.slice(comma + 1));
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
      return URL.createObjectURL(new Blob([bytes], { type: mime }));
    } catch {
      return null;
    }
  };
  const artUrl = objectUrlFromData(artDataUrl);
  const backgroundUrl = objectUrlFromData(backgroundDataUrl);
  const portraitUrl = objectUrlFromData(portraitDataUrl);

  const colors = theme.colors && typeof theme.colors === "object" ? theme.colors : {};
  const presentation = theme.presentation && typeof theme.presentation === "object" ? theme.presentation : {};
  const variables = {
    "--dream-skin-background": colors.background || "#14171a",
    "--dream-skin-surface": colors.panel || "#1d2226",
    "--dream-skin-surface-alt": colors.panelAlt || "#252b30",
    "--dream-skin-accent": colors.accent || "#6da7ff",
    "--dream-skin-accent-alt": colors.accentAlt || colors.accent || "#9dc2ff",
    "--dream-skin-secondary": colors.secondary || "#7dd3fc",
    "--dream-skin-highlight": colors.highlight || "#8b5cf6",
    "--dream-skin-text": colors.text || "#f5f7fa",
    "--dream-skin-muted": colors.muted || "#a7b0ba",
    "--dream-skin-line": colors.line || "rgba(255,255,255,.16)",
    "--dream-skin-tone": presentation.tone || "dark",
    "--dream-skin-copy-width": `${presentation.copyWidth || 42}%`,
    "--dream-skin-preview-position": presentation.previewPosition || "center center",
    "--dream-skin-page-position": presentation.pagePosition || "center center",
    "--dream-skin-hero-position": presentation.heroPosition || "center center",
    "--dream-skin-art": artUrl ? `url("${artUrl}")` : "none",
    "--dream-skin-backdrop": backgroundUrl ? `url("${backgroundUrl}")` : (artUrl ? `url("${artUrl}")` : "none"),
    "--dream-skin-portrait": portraitUrl ? `url("${portraitUrl}")` : "none",
    "--dream-skin-name": JSON.stringify(theme.name || "Codex Dream Skin"),
    "--dream-skin-subtitle": JSON.stringify(theme.brandSubtitle || "CODEX DREAM SKIN"),
    "--dream-skin-tagline": JSON.stringify(theme.tagline || "Make something wonderful."),
    "--dream-skin-status": JSON.stringify(theme.statusText || "THEME ONLINE"),
    "--dream-skin-quote": JSON.stringify(theme.quote || "MAKE SOMETHING WONDERFUL"),
  };
  for (const [name, value] of Object.entries(variables)) root.style.setProperty(name, value);
  root.classList.add("codex-dream-skin");
  root.dataset.dreamTone = presentation.tone || "dark";
  root.dataset.dreamCopyAlign = presentation.copyAlign || "left";
  root.dataset.dreamProfile = presentation.profile === "immersive" || presentation.profile === "background-only"
    ? presentation.profile
    : "standard";
  root.dataset.dreamSkin = "active";

  const removeChrome = () => document.getElementById(CHROME_ID)?.remove();
  const findHome = () => {
    const main = document.querySelector('[role="main"]');
    const hasHomeMarker = main?.querySelector('[data-testid="home-icon"], [data-feature="game-source"]');
    const hasSuggestions = main?.querySelector('.group\\/home-suggestions');
    return hasHomeMarker && hasSuggestions ? main : null;
  };
  const ensureChrome = () => {
    if (window[DISABLED_KEY] || root.dataset.dreamProfile !== "immersive") {
      removeChrome();
      delete root.dataset.dreamHome;
      return;
    }
    const shell = document.querySelector("main.main-surface") || document.querySelector("main");
    if (!shell || !document.body) return;
    let chrome = document.getElementById(CHROME_ID);
    if (!chrome) {
      chrome = document.createElement("div");
      chrome.id = CHROME_ID;
      chrome.setAttribute("aria-hidden", "true");
      chrome.innerHTML = `<section class="dream-skin-hero"><span class="dream-skin-kicker"></span><b></b><p></p></section><figure class="dream-skin-portrait-card"><img alt="" /></figure>`;
      document.body.appendChild(chrome);
    }
    const box = shell.getBoundingClientRect();
    chrome.style.left = `${Math.round(box.left)}px`;
    chrome.style.top = `${Math.round(box.top)}px`;
    chrome.style.width = `${Math.round(box.width)}px`;
    chrome.style.height = `${Math.round(box.height)}px`;
    chrome.querySelector(".dream-skin-kicker").textContent = theme.brandSubtitle || "CODEX DREAM SKIN";
    chrome.querySelector(".dream-skin-hero b").textContent = theme.name || "Codex Dream Skin";
    chrome.querySelector(".dream-skin-hero p").textContent = theme.tagline || "Make something wonderful.";
    chrome.querySelector(".dream-skin-portrait-card img").src = portraitUrl || "";
    const home = findHome();
    for (const previousHome of document.querySelectorAll(".dream-skin-home")) {
      if (previousHome !== home) previousHome.classList.remove("dream-skin-home");
    }
    home?.classList.add("dream-skin-home");
    chrome.classList.toggle("dream-skin-home", Boolean(home));
    if (home) root.dataset.dreamHome = "true";
    else delete root.dataset.dreamHome;
  };

  document.getElementById(STYLE_ID)?.remove();
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = cssText;
  document.head.appendChild(style);
  ensureChrome();
  const observer = new MutationObserver((mutations) => {
    const chrome = document.getElementById(CHROME_ID);
    if (mutations.some((mutation) => !chrome?.contains(mutation.target))) ensureChrome();
  });
  observer.observe(root, { childList: true, subtree: true });
  const resizeHandler = () => ensureChrome();
  window.addEventListener("resize", resizeHandler, { passive: true });

  const cleanup = () => {
    window[DISABLED_KEY] = true;
    observer.disconnect();
    window.removeEventListener("resize", resizeHandler);
    removeChrome();
    root.classList.remove("codex-dream-skin");
    delete root.dataset.dreamTone;
    delete root.dataset.dreamCopyAlign;
    delete root.dataset.dreamProfile;
    delete root.dataset.dreamHome;
    delete root.dataset.dreamSkin;
    document.querySelectorAll(".dream-skin-home").forEach((node) => node.classList.remove("dream-skin-home"));
    for (const name of Object.keys(variables)) root.style.removeProperty(name);
    document.getElementById(STYLE_ID)?.remove();
    if (artUrl) URL.revokeObjectURL(artUrl);
    if (backgroundUrl) URL.revokeObjectURL(backgroundUrl);
    if (portraitUrl) URL.revokeObjectURL(portraitUrl);
    delete window[STATE_KEY];
    return true;
  };
  window[STATE_KEY] = { version: VERSION, themeId: theme.id || "custom", themeCount: Array.isArray(themeCatalog?.themes) ? themeCatalog.themes.length : 1, cleanup };
  return { installed: true, version: VERSION, themeId: window[STATE_KEY].themeId, themeCount: window[STATE_KEY].themeCount };
})(__DREAM_SKIN_CSS_JSON__, __DREAM_SKIN_ART_JSON__, __DREAM_SKIN_BACKGROUND_JSON__, __DREAM_SKIN_PORTRAIT_JSON__, __DREAM_SKIN_THEME_JSON__, __DREAM_SKIN_CATALOG_JSON__)
