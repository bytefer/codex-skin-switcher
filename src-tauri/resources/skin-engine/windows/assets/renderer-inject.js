((cssText, themeCatalog, bundleId) => {
  const STATE_KEY = "__CODEX_DREAM_SKIN_STATE__";
  const STYLE_ID = "codex-dream-skin-style";
  const CHROME_ID = "codex-dream-skin-chrome";
  const CONTROLS_ID = "codex-dream-skin-controls";
  const STORAGE_KEY = "codex-dream-skin-theme";
  const ART_REQUEST_MARKER = "__CODEX_DREAM_SKIN_ART_REQUEST__";
  const ART_BINDING = "__CODEX_DREAM_SKIN_ART_BINDING__";
  const SKIN_VERSION = __DREAM_SKIN_VERSION_JSON__;
  const themes = Array.isArray(themeCatalog?.themes) ? themeCatalog.themes : [];
  const themeById = new Map(themes.map((theme) => [theme.id, theme]));
  if (!themes.length) throw new Error("Dream Skin did not receive any valid theme packs.");
  const catalogSignature = themes.map((theme) => theme.id).join(",");
  const previous = window[STATE_KEY];
  if (!window.__CODEX_DREAM_SKIN_DISABLED__ && previous?.bundleId === bundleId) {
    previous.ensure?.();
    return {
      installed: true,
      reused: true,
      version: SKIN_VERSION,
      bundleId,
      themeId: previous.themeId,
      themeCount: themes.length,
    };
  }

  const paletteVariables = {
    accent: "--dream-accent",
    accentStrong: "--dream-accent-strong",
    accentSoft: "--dream-accent-soft",
    accentFaint: "--dream-accent-faint",
    accentRgb: "--dream-accent-rgb",
    highlight: "--dream-highlight",
    secondary: "--dream-secondary",
    ink: "--dream-ink",
    inkRgb: "--dream-ink-rgb",
    muted: "--dream-muted",
    canvas: "--dream-canvas",
    sidebar: "--dream-sidebar",
    surface: "--dream-surface",
    surfaceSolid: "--dream-surface-solid",
    elevated: "--dream-elevated",
    control: "--dream-control",
    mainSurface: "--dream-main-surface",
    line: "--dream-line",
    heavyLine: "--dream-heavy-line",
    grid: "--dream-grid-color",
    shadowRgb: "--dream-shadow-rgb",
    codeBackground: "--dream-code-background",
    buttonText: "--dream-button-text",
  };

  const layoutVariables = {
    copyWidth: "--dream-copy-width",
    heroPosition: "--dream-hero-position",
    pagePosition: "--dream-page-position",
    previewPosition: "--dream-preview-position",
    bodyBackground: "--dream-body-background",
    heroOverlay: "--dream-hero-overlay",
    pageOverlay: "--dream-page-overlay",
    homeOverlay: "--dream-home-overlay",
    titleColor: "--dream-title-color",
    titleShadow: "--dream-title-shadow",
  };

  const themeVariableNames = [
    ...Object.values(paletteVariables),
    ...Object.values(layoutVariables),
    "--dream-color-scheme",
    "--dream-art-preview",
    "--dream-background-art",
    "--dream-portrait",
  ];

  window.__CODEX_DREAM_SKIN_DISABLED__ = false;
  previous?.detachListeners?.();
  if (previous?.observer) previous.observer.disconnect();
  if (previous?.layoutObserver) previous.layoutObserver.disconnect();
  if (previous?.timer) clearInterval(previous.timer);
  if (previous?.scheduler?.timeout) clearTimeout(previous.scheduler.timeout);
  document.documentElement?.style.removeProperty("--dream-art");

  const readStoredThemeId = () => {
    try {
      return localStorage.getItem(STORAGE_KEY);
    } catch {
      return null;
    }
  };

  const persistThemeId = (themeId) => {
    try {
      localStorage.setItem(STORAGE_KEY, themeId);
    } catch {
      // The theme remains active for this renderer even if storage is unavailable.
    }
  };

  const storedThemeId = readStoredThemeId();
  const initialThemeId = themeById.has(themeCatalog.forcedThemeId)
    ? themeCatalog.forcedThemeId
    : themeById.has(previous?.themeId)
    ? previous.themeId
    : themeById.has(storedThemeId)
      ? storedThemeId
      : themeCatalog.defaultThemeId;
  let activeTheme = themeById.get(initialThemeId) ?? themes[0];
  let artUrl = null;
  let backgroundUrl = null;
  let portraitUrl = null;
  let artThemeId = null;
  let pendingArtRequest = null;
  let artRequestSequence = 0;
  let homeActive = false;
  let layoutObserver = null;
  let observedShellMain = null;
  let observedSidebar = null;
  let controlsElementWithListener = null;

  const releaseArtUrl = () => {
    const previousUrls = new Set([artUrl, backgroundUrl, portraitUrl].filter(Boolean));
    artUrl = null;
    backgroundUrl = null;
    portraitUrl = null;
    artThemeId = null;
    document.documentElement?.style.removeProperty("--dream-art");
    document.documentElement?.style.removeProperty("--dream-background-art");
    document.documentElement?.style.removeProperty("--dream-portrait");
    for (const url of previousUrls) setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  const createArtUrl = (artDataUrl) => {
    const comma = artDataUrl.indexOf(",");
    const mime = artDataUrl.slice(5, artDataUrl.indexOf(";", 5)) || "image/jpeg";
    const binary = atob(artDataUrl.slice(comma + 1));
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return URL.createObjectURL(new Blob([bytes], { type: mime }));
  };

  const provideArt = (delivery) => {
    if (!delivery || pendingArtRequest?.requestId !== delivery.requestId ||
        pendingArtRequest.themeId !== delivery.themeId || activeTheme.id !== delivery.themeId) {
      return false;
    }
    try {
      pendingArtRequest = null;
      const previousUrls = new Set([artUrl, backgroundUrl, portraitUrl].filter(Boolean));
      artUrl = createArtUrl(delivery.artDataUrl);
      backgroundUrl = createArtUrl(delivery.backgroundDataUrl || delivery.artDataUrl);
      portraitUrl = delivery.portraitDataUrl ? createArtUrl(delivery.portraitDataUrl) : null;
      artThemeId = delivery.themeId;
      document.documentElement?.style.setProperty("--dream-art", `url("${artUrl}")`, "important");
      document.documentElement?.style.setProperty("--dream-background-art", `url("${backgroundUrl}")`, "important");
      if (portraitUrl) document.documentElement?.style.setProperty("--dream-portrait", `url("${portraitUrl}")`, "important");
      const portrait = document.querySelector(".dream-portrait-card");
      const portraitImage = portrait?.querySelector("img");
      if (portrait instanceof HTMLElement) portrait.hidden = !portraitUrl;
      if (portraitImage instanceof HTMLImageElement) portraitImage.src = portraitUrl || "";
      for (const url of previousUrls) setTimeout(() => URL.revokeObjectURL(url), 0);
      return true;
    } catch {
      pendingArtRequest = null;
      return false;
    }
  };

  const requestArt = (theme) => {
    if (artThemeId === theme.id || pendingArtRequest?.themeId === theme.id) return;
    const requestId = `${Date.now().toString(36)}-${(++artRequestSequence).toString(36)}`;
    pendingArtRequest = { requestId, themeId: theme.id };
    const request = JSON.stringify({ requestId, themeId: theme.id });
    try {
      // Runtime.addBinding is reliable on Windows CDP sessions. Keep the
      // console path as a fallback for an already-open renderer from an older
      // injector, which does not yet have the binding registered.
      if (typeof globalThis[ART_BINDING] === "function") {
        globalThis[ART_BINDING](request);
      } else {
        console.debug(ART_REQUEST_MARKER, request);
      }
    } catch {
      pendingArtRequest = null;
    }
  };

  const updateChromeTheme = (theme) => {
    const chrome = document.getElementById(CHROME_ID);
    if (!chrome) return;
    const edition = chrome.querySelector(".dream-brand-edition");
    const statusName = chrome.querySelector(".dream-status-name");
    const statusCount = chrome.querySelector(".dream-status-count");
    if (edition) edition.textContent = theme.brand;
    if (statusName) statusName.textContent = theme.name;
    if (statusCount) statusCount.textContent = `${themes.indexOf(theme) + 1} / ${themes.length}`;
  };

  const updateThemeControls = (theme) => {
    const controls = document.getElementById(CONTROLS_ID);
    if (!controls) return;
    const trigger = controls.querySelector(".dream-theme-trigger");
    if (trigger) {
      const label = `\u9009\u62E9\u4E3B\u9898\uFF0C\u5F53\u524D\u4E3A${theme.name}`;
      trigger.setAttribute("aria-label", label);
      trigger.setAttribute("title", label);
    }
    for (const option of controls.querySelectorAll(".dream-theme-option")) {
      const selected = option.dataset.themeId === theme.id;
      option.setAttribute("aria-pressed", String(selected));
      option.tabIndex = 0;
    }
  };

  const applyTheme = (themeId, { persist = true } = {}) => {
    const theme = themeById.get(themeId) ?? themeById.get(themeCatalog.defaultThemeId) ?? themes[0];
    const root = document.documentElement;
    if (!root) return theme;
    const themeChanged = activeTheme?.id !== theme.id;
    if (themeChanged) {
      pendingArtRequest = null;
      releaseArtUrl();
    }
    for (const [key, variable] of Object.entries(paletteVariables)) {
      root.style.setProperty(variable, theme.palette[key], "important");
    }
    for (const [key, variable] of Object.entries(layoutVariables)) {
      root.style.setProperty(variable, theme.layout[key], "important");
    }
    root.style.setProperty("--dream-color-scheme", theme.mode, "important");
    root.dataset.dreamSkin = "active";
    root.dataset.dreamMode = theme.mode;
    root.dataset.dreamCopy = theme.layout.copyAlign;
    root.dataset.dreamProfile = theme.visualProfile ?? "standard";
    root.style.setProperty("--dream-art-preview", `url("${theme.previewDataUrl}")`, "important");

    activeTheme = theme;
    requestArt(theme);
    if (persist) persistThemeId(theme.id);
    updateChromeTheme(theme);
    updateThemeControls(theme);
    return theme;
  };

  const existingStyle = document.getElementById(STYLE_ID);
  if (existingStyle) {
    existingStyle.textContent = cssText;
    existingStyle.dataset.dreamVersion = SKIN_VERSION;
  }

  const ensureChrome = (shellMain, home) => {
    let chrome = document.getElementById(CHROME_ID);
    if (!chrome || chrome.parentElement !== document.body) {
      chrome?.remove();
      chrome = document.createElement("div");
      chrome.id = CHROME_ID;
      chrome.setAttribute("aria-hidden", "true");
      document.body.appendChild(chrome);
    }

    if (chrome.dataset.dreamVersion !== SKIN_VERSION) {
      chrome.innerHTML = `
        <div class="dream-brand">
          <span class="dream-brand-mark">C</span>
          <span><b>CODEX</b><small class="dream-brand-edition"></small></span>
        </div>
        <div class="dream-status">
          <span><b class="dream-status-name"></b><small class="dream-status-count"></small></span>
          <i class="dream-status-mark"></i>
        </div>
        <figure class="dream-portrait-card" hidden><img alt="" /></figure>
        <div class="dream-hud-lines"><i></i><i></i><i></i><i></i><i></i><i></i></div>`;
      chrome.dataset.dreamVersion = SKIN_VERSION;
    }

    const shellBox = shellMain.getBoundingClientRect();
    chrome.style.left = `${Math.round(shellBox.left)}px`;
    chrome.style.top = `${Math.round(shellBox.top)}px`;
    chrome.style.width = `${Math.round(shellBox.width)}px`;
    chrome.style.height = `${Math.round(shellBox.height)}px`;
    chrome.classList.toggle("dream-home-shell", Boolean(home));
    const portrait = chrome.querySelector(".dream-portrait-card");
    const portraitImage = portrait?.querySelector("img");
    if (portrait instanceof HTMLElement) portrait.hidden = !portraitUrl;
    if (portraitImage instanceof HTMLImageElement) portraitImage.src = portraitUrl || "";
    updateChromeTheme(activeTheme);
  };

  const renderThemeOptions = (controls) => {
    const grid = controls.querySelector(".dream-theme-grid");
    if (!grid) return;
    grid.replaceChildren();
    for (const theme of themes) {
      const option = document.createElement("button");
      option.type = "button";
      option.className = "dream-theme-option";
      option.dataset.themeId = theme.id;
      option.setAttribute("aria-pressed", String(theme.id === activeTheme.id));
      option.setAttribute("title", theme.description);
      option.style.setProperty("--theme-accent", theme.palette.accent);
      option.style.setProperty("--theme-highlight", theme.palette.highlight);
      option.style.setProperty("--theme-soft", theme.palette.accentSoft);
      option.style.setProperty("--theme-ink", theme.palette.ink);
      option.style.setProperty("--theme-surface", theme.palette.surfaceSolid);
      option.style.setProperty("--theme-preview", `url("${theme.previewDataUrl}")`);
      option.style.setProperty("--theme-preview-position", theme.layout.previewPosition);

      const preview = document.createElement("span");
      preview.className = "dream-theme-preview";
      const selected = document.createElement("span");
      selected.className = "dream-theme-selected";
      selected.setAttribute("aria-hidden", "true");
      preview.appendChild(selected);

      const copy = document.createElement("span");
      copy.className = "dream-theme-option-copy";
      const name = document.createElement("b");
      name.textContent = theme.name;
      const description = document.createElement("small");
      description.textContent = theme.description;
      copy.append(name, description);
      option.append(preview, copy);
      grid.appendChild(option);
    }
  };

  const setPickerOpen = (open, { restoreFocus = false } = {}) => {
    const controls = document.getElementById(CONTROLS_ID);
    const trigger = controls?.querySelector(".dream-theme-trigger");
    const panel = controls?.querySelector(".dream-theme-panel");
    if (!trigger || !panel) return;
    panel.hidden = !open;
    trigger.setAttribute("aria-expanded", String(open));
    if (open) panel.focus({ preventScroll: true });
    else if (restoreFocus) trigger.focus({ preventScroll: true });
  };

  const onControlsClick = (event) => {
    const trigger = event.target.closest(".dream-theme-trigger");
    if (trigger) {
      event.preventDefault();
      const expanded = trigger.getAttribute("aria-expanded") === "true";
      setPickerOpen(!expanded);
      return;
    }
    if (event.target.closest(".dream-theme-close")) {
      event.preventDefault();
      setPickerOpen(false, { restoreFocus: true });
      return;
    }
    const option = event.target.closest(".dream-theme-option");
    if (option?.dataset.themeId) {
      event.preventDefault();
      applyTheme(option.dataset.themeId);
      setPickerOpen(false, { restoreFocus: true });
    }
  };

  const onDocumentPointerDown = (event) => {
    const controls = document.getElementById(CONTROLS_ID);
    const panel = controls?.querySelector(".dream-theme-panel");
    if (!controls || !panel || panel.hidden || controls.contains(event.target)) return;
    setPickerOpen(false);
  };

  const onDocumentKeyDown = (event) => {
    const controls = document.getElementById(CONTROLS_ID);
    const panel = controls?.querySelector(".dream-theme-panel");
    if (event.key === "Escape" && panel && !panel.hidden) {
      event.preventDefault();
      setPickerOpen(false, { restoreFocus: true });
    }
  };

  const ensureControls = (shellMain) => {
    let controls = document.getElementById(CONTROLS_ID);
    if (!controls || controls.parentElement !== document.body) {
      controls?.remove();
      controls = document.createElement("div");
      controls.id = CONTROLS_ID;
      document.body.appendChild(controls);
    }

    if (controls.dataset.dreamVersion !== SKIN_VERSION) {
      controls.innerHTML = `
        <button class="dream-theme-trigger" type="button" aria-expanded="false">
          <span class="dream-theme-swatch" aria-hidden="true"><i></i><i></i><i></i></span>
        </button>
        <section class="dream-theme-panel" role="dialog" aria-label="\u9009\u62E9\u4E3B\u9898" tabindex="-1" hidden>
          <header>
            <span><b>\u9009\u62E9\u4E3B\u9898</b><small>\u5373\u65F6\u5E94\u7528\u5230\u9996\u9875\u548C\u6240\u6709\u5BF9\u8BDD</small></span>
            <button class="dream-theme-close" type="button" aria-label="\u5173\u95ED\u4E3B\u9898\u9009\u62E9\u5668" title="\u5173\u95ED">&times;</button>
          </header>
          <div class="dream-theme-grid"></div>
        </section>`;
      controls.dataset.dreamVersion = SKIN_VERSION;
    }

    const renderedCatalogSignature = [...controls.querySelectorAll(".dream-theme-option")]
      .map((option) => option.dataset.themeId)
      .join(",");
    if (controls.dataset.dreamCatalog !== catalogSignature || renderedCatalogSignature !== catalogSignature) {
      renderThemeOptions(controls);
      controls.dataset.dreamCatalog = catalogSignature;
    }

    if (controlsElementWithListener !== controls) {
      controls.addEventListener("click", onControlsClick);
      controlsElementWithListener = controls;
    }

    const shellBox = shellMain.getBoundingClientRect();
    const sidebar = document.querySelector("aside.app-shell-left-panel");
    const sidebarBox = sidebar?.getBoundingClientRect();
    const trigger = controls.querySelector(".dream-theme-trigger");
    const panel = controls.querySelector(".dream-theme-panel");
    const triggerLeft = sidebarBox?.width > 110
      ? Math.max(12, sidebarBox.right - 70)
      : Math.max(12, shellBox.left + 12);
    const triggerTop = Math.max(6, (sidebarBox?.top ?? shellBox.top) + 8);
    const panelWidth = Math.min(380, Math.max(280, innerWidth - 24));
    const panelLeft = Math.min(
      Math.max(12, (sidebarBox?.right ?? shellBox.left) - 220),
      Math.max(12, innerWidth - panelWidth - 12),
    );
    if (trigger) {
      trigger.style.left = `${Math.round(triggerLeft)}px`;
      trigger.style.top = `${Math.round(triggerTop)}px`;
    }
    if (panel) {
      panel.style.left = `${Math.round(panelLeft)}px`;
      panel.style.top = `${Math.round(triggerTop + 38)}px`;
    }
    updateThemeControls(activeTheme);
  };

  const ensure = () => {
    if (window.__CODEX_DREAM_SKIN_DISABLED__) return;
    const root = document.documentElement;
    if (!root) return;
    root.classList.add("codex-dream-skin");

    let style = document.getElementById(STYLE_ID);
    if (!style) {
      style = document.createElement("style");
      style.id = STYLE_ID;
      (document.head || root).appendChild(style);
    }
    if (style.dataset.dreamVersion !== SKIN_VERSION) {
      style.textContent = cssText;
      style.dataset.dreamVersion = SKIN_VERSION;
    }

    if (root.dataset.dreamSkin !== "active" || !root.style.getPropertyValue("--dream-art-preview")) {
      applyTheme(activeTheme.id, { persist: false });
    }
    const shellMain = document.querySelector("main.main-surface") || document.querySelector("main");
    const home = document.querySelector('[role="main"]:has([data-testid="home-icon"])');
    for (const candidate of document.querySelectorAll('[role="main"].dream-home')) {
      if (candidate !== home) candidate.classList.remove("dream-home");
    }
    if (home) home.classList.add("dream-home");
    homeActive = Boolean(home);
    root.classList.toggle("dream-home-active", homeActive);
    requestArt(activeTheme);

    if (!shellMain || !document.body) return;
    const sidebar = document.querySelector("aside.app-shell-left-panel");
    if (layoutObserver && observedShellMain !== shellMain) {
      if (observedShellMain) layoutObserver.unobserve(observedShellMain);
      layoutObserver.observe(shellMain);
      observedShellMain = shellMain;
    }
    if (layoutObserver && observedSidebar !== sidebar) {
      if (observedSidebar) layoutObserver.unobserve(observedSidebar);
      if (sidebar) layoutObserver.observe(sidebar);
      observedSidebar = sidebar;
    }
    shellMain.classList.toggle("dream-home-shell", Boolean(home));
    ensureChrome(shellMain, home);
    ensureControls(shellMain);
  };

  const detachListeners = () => {
    document.removeEventListener("pointerdown", onDocumentPointerDown, true);
    document.removeEventListener("keydown", onDocumentKeyDown, true);
    window.removeEventListener("resize", scheduleEnsure);
    controlsElementWithListener?.removeEventListener("click", onControlsClick);
    controlsElementWithListener = null;
  };

  const cleanup = () => {
    window.__CODEX_DREAM_SKIN_DISABLED__ = true;
    detachListeners();
    const root = document.documentElement;
    root?.classList.remove("codex-dream-skin");
    root?.classList.remove("dream-home-active");
    root?.removeAttribute("data-dream-skin");
    root?.removeAttribute("data-dream-mode");
    root?.removeAttribute("data-dream-copy");
    root?.removeAttribute("data-dream-profile");
    root?.style.removeProperty("--dream-art");
    for (const variable of themeVariableNames) root?.style.removeProperty(variable);
    document.querySelectorAll(".dream-home").forEach((node) => node.classList.remove("dream-home"));
    document.querySelectorAll(".dream-home-shell").forEach((node) => node.classList.remove("dream-home-shell"));
    document.getElementById(STYLE_ID)?.remove();
    document.getElementById(CHROME_ID)?.remove();
    document.getElementById(CONTROLS_ID)?.remove();
    const state = window[STATE_KEY];
    state?.observer?.disconnect();
    state?.layoutObserver?.disconnect();
    if (state?.timer) clearInterval(state.timer);
    if (state?.scheduler?.timeout) clearTimeout(state.scheduler.timeout);
    pendingArtRequest = null;
    releaseArtUrl();
    delete window[STATE_KEY];
    return true;
  };

  const scheduler = { timeout: null };
  const scheduleEnsure = () => {
    if (scheduler.timeout) clearTimeout(scheduler.timeout);
    scheduler.timeout = setTimeout(() => {
      scheduler.timeout = null;
      ensure();
    }, 120);
  };

  const relevantSelector = 'main, aside.app-shell-left-panel, [role="main"], [data-testid="home-icon"]';
  const nodeContainsRelevantShell = (node) => node instanceof Element &&
    (node.matches(relevantSelector) || Boolean(node.querySelector(relevantSelector)));
  const mutationNeedsEnsure = (records) => records.some((record) => {
    for (const node of record.removedNodes) {
      if (node instanceof Element &&
          ([STYLE_ID, CHROME_ID, CONTROLS_ID].includes(node.id) || nodeContainsRelevantShell(node))) return true;
    }
    for (const node of record.addedNodes) {
      if (nodeContainsRelevantShell(node)) return true;
    }
    return false;
  });

  document.addEventListener("pointerdown", onDocumentPointerDown, true);
  document.addEventListener("keydown", onDocumentKeyDown, true);
  window.addEventListener("resize", scheduleEnsure, { passive: true });
  layoutObserver = new ResizeObserver(scheduleEnsure);
  const observer = new MutationObserver((records) => {
    if (mutationNeedsEnsure(records)) scheduleEnsure();
  });
  observer.observe(document.body || document.documentElement, { childList: true, subtree: true });
  const timer = setInterval(() => {
    const root = document.documentElement;
    if (!root?.classList.contains("codex-dream-skin") || !document.getElementById(STYLE_ID) ||
        !document.getElementById(CHROME_ID) || !document.getElementById(CONTROLS_ID)) {
      scheduleEnsure();
    }
  }, 30000);
  window[STATE_KEY] = {
    ensure,
    cleanup,
    detachListeners,
    observer,
    layoutObserver,
    timer,
    scheduler,
    provideArt,
    get themeId() { return activeTheme.id; },
    themes: themes.map(({ previewDataUrl, ...theme }) => theme),
    get artUrl() { return artUrl; },
    get fullArtworkLoaded() { return artThemeId === activeTheme.id && Boolean(artUrl); },
    get runtimeArtwork() { return activeTheme.runtimeArt ?? null; },
    bundleId,
    catalogSignature,
    version: SKIN_VERSION,
  };

  applyTheme(activeTheme.id);
  ensure();
  if (previous?.artUrl && previous.artUrl !== artUrl) {
    setTimeout(() => URL.revokeObjectURL(previous.artUrl), 0);
  }
  return {
    installed: true,
    reused: false,
    version: SKIN_VERSION,
    bundleId,
    themeId: activeTheme.id,
    themeCount: themes.length,
  };
})(__DREAM_CSS_JSON__, __DREAM_THEMES_JSON__, __DREAM_BUNDLE_ID_JSON__)
