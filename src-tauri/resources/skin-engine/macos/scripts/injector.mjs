import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const SKIN_VERSION = "1.0.0";
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
const MAX_ART_BYTES = 16 * 1024 * 1024;
const MAX_PREVIEW_BYTES = 2 * 1024 * 1024;
const MAX_INLINE_ART_PREVIEW_BYTES = 768 * 1024;
const SUPPORTED_ART = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif"]);
const THEME_SWITCH_MARKER = "__CODEX_DREAM_SKIN_THEME_SWITCH__";

function parseArgs(argv) {
  const options = {
    port: 9341,
    mode: "watch",
    timeoutMs: 30000,
    screenshot: null,
    reload: false,
    themeDir: null,
    switchThemeId: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--port") options.port = Number(argv[++i]);
    else if (arg === "--once") options.mode = "once";
    else if (arg === "--watch") options.mode = "watch";
    else if (arg === "--verify") options.mode = "verify";
    else if (arg === "--remove") options.mode = "remove";
    else if (arg === "--check-payload") options.mode = "check";
    else if (arg === "--switch-theme-id") {
      options.mode = "switch";
      options.switchThemeId = argv[++i];
    }
    else if (arg === "--timeout-ms") options.timeoutMs = Number(argv[++i]);
    else if (arg === "--screenshot") options.screenshot = path.resolve(argv[++i]);
    else if (arg === "--theme-dir") options.themeDir = path.resolve(argv[++i]);
    else if (arg === "--reload") options.reload = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!Number.isInteger(options.port) || options.port < 1024 || options.port > 65535) {
    throw new Error(`Invalid port: ${options.port}`);
  }
  if (!Number.isFinite(options.timeoutMs) || options.timeoutMs < 250 || options.timeoutMs > 120000) {
    throw new Error(`Invalid timeout: ${options.timeoutMs}`);
  }
  if (options.mode === "switch" &&
      (typeof options.switchThemeId !== "string" || options.switchThemeId.length < 1 || options.switchThemeId.length > 80)) {
    throw new Error("--switch-theme-id requires a theme id no longer than 80 characters");
  }
  return options;
}

function validatedDebuggerUrl(target, port) {
  const url = new URL(target.webSocketDebuggerUrl);
  if (url.protocol !== "ws:" || !LOOPBACK_HOSTS.has(url.hostname) || Number(url.port) !== port) {
    throw new Error(`Rejected non-loopback CDP WebSocket URL: ${url.href}`);
  }
  return url.href;
}

class CdpSession {
  constructor(target, port) {
    this.target = target;
    this.ws = new WebSocket(validatedDebuggerUrl(target, port));
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    this.closed = false;
  }

  async open() {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("CDP WebSocket open timed out")), 5000);
      this.ws.addEventListener("open", () => { clearTimeout(timeout); resolve(); }, { once: true });
      this.ws.addEventListener("error", () => { clearTimeout(timeout); reject(new Error("CDP WebSocket open failed")); }, { once: true });
    });
    this.ws.addEventListener("message", (event) => this.onMessage(event));
    this.ws.addEventListener("close", () => {
      this.closed = true;
      for (const waiter of this.pending.values()) {
        clearTimeout(waiter.timeout);
        waiter.reject(new Error("CDP socket closed"));
      }
      this.pending.clear();
    });
    await this.send("Runtime.enable");
    await this.send("Page.enable");
    return this;
  }

  onMessage(event) {
    const message = JSON.parse(String(event.data));
    if (message.id) {
      const waiter = this.pending.get(message.id);
      if (!waiter) return;
      clearTimeout(waiter.timeout);
      this.pending.delete(message.id);
      if (message.error) waiter.reject(new Error(`${message.error.message} (${message.error.code})`));
      else waiter.resolve(message.result);
      return;
    }
    for (const listener of this.listeners.get(message.method) ?? []) listener(message.params ?? {});
  }

  on(method, listener) {
    const listeners = this.listeners.get(method) ?? [];
    listeners.push(listener);
    this.listeners.set(method, listeners);
  }

  send(method, params = {}) {
    if (this.closed) return Promise.reject(new Error("CDP session is closed"));
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP command timed out: ${method}`));
      }, 10000);
      this.pending.set(id, { resolve, reject, timeout });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression) {
    const result = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: false,
    });
    if (result.exceptionDetails) {
      const detail = result.exceptionDetails.exception?.description ?? result.exceptionDetails.text;
      throw new Error(`Renderer evaluation failed: ${detail}`);
    }
    return result.result?.value;
  }

  close() {
    if (!this.closed) this.ws.close();
    this.closed = true;
  }
}

async function listAppTargets(port) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2000);
  try {
    const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const targets = await response.json();
    return targets.filter((item) => {
      if (item.type !== "page" || !item.url?.startsWith("app://") || !item.webSocketDebuggerUrl) return false;
      try {
        validatedDebuggerUrl(item, port);
        return true;
      } catch {
        return false;
      }
    });
  } finally {
    clearTimeout(timeout);
  }
}

async function probeSession(session) {
  return session.evaluate(`(() => {
    const markers = {
      shell: Boolean(document.querySelector('main.main-surface')),
      sidebar: Boolean(document.querySelector('aside.app-shell-left-panel')),
      composer: Boolean(document.querySelector('.composer-surface-chrome')),
      main: Boolean(document.querySelector('[role="main"]')),
    };
    return {
      title: document.title,
      href: location.href,
      markers,
      codex: markers.shell && markers.sidebar && (markers.composer || markers.main),
    };
  })()`);
}

async function connectTarget(target, port) {
  return new CdpSession(target, port).open();
}

async function connectCodexTargets(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const targets = await listAppTargets(port);
      const connected = [];
      for (const target of targets) {
        let session;
        try {
          session = await connectTarget(target, port);
          const probe = await probeSession(session);
          if (probe?.codex) connected.push({ target, session, probe });
          else session.close();
        } catch (error) {
          session?.close();
          lastError = error;
        }
      }
      if (connected.length) return connected;
      lastError = new Error("No page matched the expected Codex shell markers");
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 350));
  }
  throw new Error(`No verified Codex renderer on 127.0.0.1:${port}: ${lastError?.message ?? "timed out"}`);
}

// Removal is deliberately less selective than injection. A partially
// injected or recently changed Codex page may not satisfy every shell marker,
// but it can still contain Dream Skin DOM and CSS that must be cleaned up.
async function connectRemovalTargets(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const targets = await listAppTargets(port);
      const connected = [];
      for (const target of targets) {
        let session;
        try {
          session = await connectTarget(target, port);
          connected.push({ target, session, probe: null });
        } catch (error) {
          session?.close();
          lastError = error;
        }
      }
      if (connected.length) return connected;
      lastError = new Error("No reachable local Codex app page was found");
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 350));
  }
  throw new Error(`No reachable Codex renderer on 127.0.0.1:${port}: ${lastError?.message ?? "timed out"}`);
}

function imageMime(file) {
  const extension = path.extname(file).toLowerCase();
  if (extension === ".jpg" || extension === ".jpeg") return "image/jpeg";
  if (extension === ".gif") return "image/gif";
  if (extension === ".webp") return "image/webp";
  return "image/png";
}

async function optionalFileStat(file) {
  try {
    return await fs.stat(file);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

async function loadTheme(themeDir, { fallbackToDefault = true } = {}) {
  // The bundled Red Horizon pack is the canonical fallback. Keeping a second
  // copy under assets/ used to add the same 1.6 MB artwork to every app bundle.
  const defaultThemeRoot = path.join(root, "themes", "red-horizon");
  let assetsRoot = fallbackToDefault ? defaultThemeRoot : themeDir;
  if (themeDir) {
    try {
      await fs.access(path.join(themeDir, "theme.json"));
      assetsRoot = themeDir;
    } catch (error) {
      if (error.code !== "ENOENT" || !fallbackToDefault) throw error;
    }
  }
  if (!assetsRoot) throw new Error("A theme directory is required");

  const configPath = path.join(assetsRoot, "theme.json");
  const [configText, configStat] = await Promise.all([
    fs.readFile(configPath, "utf8"),
    fs.stat(configPath),
  ]);
  const raw = JSON.parse(configText);
  const backgroundOnly = raw.backgroundOnly === true;
  const primaryAsset = backgroundOnly ? raw.background : raw.hero || raw.image;
  if (raw.schemaVersion !== 1 || typeof primaryAsset !== "string" || !primaryAsset) {
    throw new Error(`${configPath} has an unsupported schema or primary theme asset`);
  }
  if (path.basename(primaryAsset) !== primaryAsset) throw new Error("Theme asset must stay inside its theme directory");
  const text = (value, fallback, max) => typeof value === "string" && value.trim()
    ? value.trim().slice(0, max) : fallback;
  const color = (value, fallback) => {
    if (typeof value !== "string") return fallback;
    const normalized = value.trim();
    return /^#[0-9a-f]{6}$/i.test(normalized) || /^rgba?\([0-9., %]+\)$/i.test(normalized)
      ? normalized
      : fallback;
  };
  const backgroundPosition = (value, fallback) => {
    if (typeof value !== "string") return fallback;
    const tokens = value.trim().split(/\s+/);
    if (tokens.length < 1 || tokens.length > 2) return fallback;
    const valid = tokens.every((token) => {
      if (["left", "center", "right", "top", "bottom"].includes(token)) return true;
      const percentage = /^(\d{1,3}(?:\.\d+)?)%$/.exec(token);
      return percentage ? Number(percentage[1]) <= 100 : false;
    });
    return valid ? tokens.join(" ") : fallback;
  };
  const colorLuminance = (value) => {
    const hex = /^#([0-9a-f]{6})$/i.exec(value);
    const rgb = hex
      ? [Number.parseInt(hex[1].slice(0, 2), 16), Number.parseInt(hex[1].slice(2, 4), 16), Number.parseInt(hex[1].slice(4, 6), 16)]
      : (value.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i)?.slice(1, 4).map(Number) ?? null);
    if (!rgb) return 0;
    const linear = rgb.map((component) => {
      const normalized = component / 255;
      return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
  };
  const colors = {
    background: color(raw.colors?.background, "#071116"),
    panel: color(raw.colors?.panel, "#0b1a20"),
    panelAlt: color(raw.colors?.panelAlt, "#10272c"),
    accent: color(raw.colors?.accent, "#7cff46"),
    accentAlt: color(raw.colors?.accentAlt, "#b8ff3d"),
    secondary: color(raw.colors?.secondary, "#36d7e8"),
    highlight: color(raw.colors?.highlight, "#642a8c"),
    text: color(raw.colors?.text, "#e9fff1"),
    muted: color(raw.colors?.muted, "#9ebdb3"),
    line: color(raw.colors?.line, "rgba(124, 255, 70, .28)"),
  };
  const fallbackTone = colorLuminance(colors.background) >= 0.48 ? "light" : "dark";
  const requestedWidth = Number(raw.presentation?.copyWidth);
  const theme = {
    schemaVersion: 1,
    id: text(raw.id, "custom", 80),
    name: text(raw.name, "Codex Dream Skin", 80),
    brandSubtitle: text(raw.brandSubtitle, "CODEX DREAM SKIN", 80),
    tagline: text(raw.tagline, "Make something wonderful.", 160),
    statusText: text(raw.statusText, "DREAM SKIN ONLINE", 80),
    quote: text(raw.quote, "MAKE SOMETHING WONDERFUL", 80),
    backgroundOnly,
    hero: backgroundOnly ? null : primaryAsset,
    background: typeof raw.background === "string" && raw.background ? raw.background : null,
    portrait: typeof raw.portrait === "string" && raw.portrait ? raw.portrait : null,
    preview: typeof raw.preview === "string" && raw.preview ? raw.preview : null,
    order: Number.isFinite(raw.order) ? raw.order : 1000,
    builtin: raw.builtin === true,
    presentation: {
      tone: ["light", "dark"].includes(raw.presentation?.tone) ? raw.presentation.tone : fallbackTone,
      profile: backgroundOnly ? "background-only" : raw.presentation?.profile === "immersive" ? "immersive" : "standard",
      copyAlign: raw.presentation?.copyAlign === "right" ? "right" : "left",
      copyWidth: Number.isFinite(requestedWidth) ? Math.min(60, Math.max(28, requestedWidth)) : 42,
      heroPosition: backgroundPosition(raw.presentation?.heroPosition, "center center"),
      pagePosition: backgroundPosition(raw.presentation?.pagePosition, "center center"),
      previewPosition: backgroundPosition(raw.presentation?.previewPosition, "center center"),
    },
    colors,
  };
  const heroPath = path.join(assetsRoot, primaryAsset);
  const heroStat = await fs.stat(heroPath);
  if (!heroStat.isFile() || heroStat.size < 1 || heroStat.size > MAX_ART_BYTES) {
    throw new Error(`Theme asset must be a non-empty file no larger than ${MAX_ART_BYTES} bytes`);
  }
  const extension = path.extname(primaryAsset).toLowerCase();
  if (!SUPPORTED_ART.has(extension)) {
    throw new Error(`Unsupported theme asset format: ${extension || "missing"}`);
  }
  let backgroundPath = null;
  let backgroundStat = null;
  if (theme.background && !theme.backgroundOnly) {
    if (path.basename(theme.background) !== theme.background) {
      throw new Error("Theme background must stay inside its theme directory");
    }
    if (!SUPPORTED_ART.has(path.extname(theme.background).toLowerCase())) {
      throw new Error(`Unsupported theme background format: ${path.extname(theme.background) || "missing"}`);
    }
    backgroundPath = path.join(assetsRoot, theme.background);
    backgroundStat = await fs.stat(backgroundPath);
    if (!backgroundStat.isFile() || backgroundStat.size < 1 || backgroundStat.size > MAX_ART_BYTES) {
      throw new Error(`Theme background must be a non-empty file no larger than ${MAX_ART_BYTES} bytes`);
    }
  }
  let portraitPath = null;
  let portraitStat = null;
  if (theme.portrait) {
    if (path.basename(theme.portrait) !== theme.portrait) {
      throw new Error("Theme portrait must stay inside its theme directory");
    }
    if (!SUPPORTED_ART.has(path.extname(theme.portrait).toLowerCase())) {
      throw new Error(`Unsupported theme portrait format: ${path.extname(theme.portrait) || "missing"}`);
    }
    portraitPath = path.join(assetsRoot, theme.portrait);
    portraitStat = await fs.stat(portraitPath);
    if (!portraitStat.isFile() || portraitStat.size < 1 || portraitStat.size > MAX_ART_BYTES) {
      throw new Error(`Theme portrait must be a non-empty file no larger than ${MAX_ART_BYTES} bytes`);
    }
  }
  let previewPath = null;
  let previewStat = null;
  if (theme.preview) {
    if (path.basename(theme.preview) !== theme.preview) {
      throw new Error("Theme preview must stay inside its theme directory");
    }
    if (!SUPPORTED_ART.has(path.extname(theme.preview).toLowerCase())) {
      throw new Error(`Unsupported theme preview format: ${path.extname(theme.preview) || "missing"}`);
    }
    previewPath = path.join(assetsRoot, theme.preview);
    previewStat = await fs.stat(previewPath);
    if (!previewStat.isFile() || previewStat.size < 1 || previewStat.size > MAX_PREVIEW_BYTES) {
      throw new Error(`Theme preview must be a non-empty file no larger than ${MAX_PREVIEW_BYTES} bytes`);
    }
  } else {
    const conventionalPreview = path.join(assetsRoot, "preview.jpg");
    const conventionalStat = await optionalFileStat(conventionalPreview);
    if (conventionalStat?.isFile() && conventionalStat.size > 0 && conventionalStat.size <= MAX_PREVIEW_BYTES) {
      previewPath = conventionalPreview;
      previewStat = conventionalStat;
    }
  }
  return { assetsRoot, configPath, configStat, heroPath, heroStat, backgroundPath, backgroundStat, portraitPath, portraitStat, previewPath, previewStat, theme };
}

async function dataUrlFor(file) {
  const bytes = await fs.readFile(file);
  return `data:${imageMime(file)};base64,${bytes.toString("base64")}`;
}

async function catalogEntry(loaded) {
  let previewDataUrl = "";
  if (loaded.previewPath) previewDataUrl = await dataUrlFor(loaded.previewPath);
  else if (loaded.heroStat.size <= MAX_INLINE_ART_PREVIEW_BYTES) previewDataUrl = await dataUrlFor(loaded.heroPath);
  return {
    id: loaded.theme.id,
    name: loaded.theme.name,
    description: loaded.theme.tagline,
    colors: loaded.theme.colors,
    presentation: loaded.theme.presentation,
    order: loaded.theme.order,
    builtin: loaded.theme.builtin,
    previewDataUrl,
  };
}

async function loadThemeCatalog(themeDir, activeLoaded) {
  const themes = [];
  const sources = new Map();
  const seenThemeIds = new Set();
  const warnings = [];
  if (themeDir) {
    const themesRoot = path.join(path.dirname(path.resolve(themeDir)), "themes");
    let entries = [];
    try {
      entries = await fs.readdir(themesRoot, { withFileTypes: true });
    } catch (error) {
      if (error.code !== "ENOENT") warnings.push(`${themesRoot}: ${error.message}`);
    }
    for (const entry of entries.filter((value) => value.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
      const sourceDir = path.join(themesRoot, entry.name);
      try {
        const loaded = await loadTheme(sourceDir, { fallbackToDefault: false });
        if (seenThemeIds.has(loaded.theme.id)) {
          warnings.push(`${sourceDir}: duplicate theme id ${loaded.theme.id}`);
          continue;
        }
        themes.push(await catalogEntry(loaded));
        seenThemeIds.add(loaded.theme.id);
        sources.set(loaded.theme.id, sourceDir);
        if (!sources.has(entry.name)) sources.set(entry.name, sourceDir);
      } catch (error) {
        warnings.push(`${sourceDir}: ${error.message}`);
      }
    }
  }

  if (!themes.some((theme) => theme.id === activeLoaded.theme.id)) {
    themes.push(await catalogEntry(activeLoaded));
  }
  themes.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return {
    data: {
      activeThemeId: activeLoaded.theme.id,
      themes,
    },
    sources,
    warnings,
  };
}

async function loadPayload(themeDir) {
  const [css, template, loaded] = await Promise.all([
    fs.readFile(path.join(root, "assets", "dream-skin.css"), "utf8"),
    fs.readFile(path.join(root, "assets", "renderer-inject.js"), "utf8"),
    loadTheme(themeDir),
  ]);
  const { heroPath, backgroundPath, portraitPath, theme } = loaded;
  const [art, background, portrait, catalog] = await Promise.all([
    fs.readFile(heroPath),
    backgroundPath ? fs.readFile(backgroundPath) : Promise.resolve(null),
    portraitPath ? fs.readFile(portraitPath) : Promise.resolve(null),
    loadThemeCatalog(themeDir, loaded),
  ]);
  const artDataUrl = `data:${imageMime(heroPath)};base64,${art.toString("base64")}`;
  const backgroundDataUrl = background ? `data:${imageMime(backgroundPath)};base64,${background.toString("base64")}` : "";
  const portraitDataUrl = portrait ? `data:${imageMime(portraitPath)};base64,${portrait.toString("base64")}` : "";
  const payload = template
    .replace("__DREAM_SKIN_CSS_JSON__", JSON.stringify(css))
    .replace("__DREAM_SKIN_ART_JSON__", JSON.stringify(artDataUrl))
    .replace("__DREAM_SKIN_BACKGROUND_JSON__", JSON.stringify(backgroundDataUrl))
    .replace("__DREAM_SKIN_PORTRAIT_JSON__", JSON.stringify(portraitDataUrl))
    .replace("__DREAM_SKIN_THEME_JSON__", JSON.stringify(theme))
    .replace("__DREAM_SKIN_CATALOG_JSON__", JSON.stringify(catalog.data))
    .replace("__DREAM_SKIN_VERSION_JSON__", JSON.stringify(SKIN_VERSION));
  const fingerprint = [
    theme.id,
    loaded.configStat.size,
    Math.trunc(loaded.configStat.mtimeMs),
    loaded.heroStat.size,
    Math.trunc(loaded.heroStat.mtimeMs),
    loaded.backgroundStat?.size ?? 0,
    Math.trunc(loaded.backgroundStat?.mtimeMs ?? 0),
    loaded.portraitStat?.size ?? 0,
    Math.trunc(loaded.portraitStat?.mtimeMs ?? 0),
  ].join(":");
  return { imageBytes: art.length, payload, theme, catalog, fingerprint };
}

async function applyToSession(session, payload) {
  return session.evaluate(payload);
}

async function pathExists(value) {
  try {
    await fs.access(value);
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

async function copyThemeFiles(loaded, destination) {
  await fs.mkdir(destination, { recursive: true, mode: 0o700 });
  const files = [
    [loaded.configPath, path.join(destination, "theme.json")],
    [loaded.heroPath, path.join(destination, loaded.theme.backgroundOnly ? loaded.theme.background : loaded.theme.hero)],
  ];
  if (loaded.portraitPath) {
    files.push([loaded.portraitPath, path.join(destination, loaded.theme.portrait)]);
  }
  if (loaded.backgroundPath) {
    files.push([loaded.backgroundPath, path.join(destination, loaded.theme.background)]);
  }
  if (loaded.previewPath) {
    const previewName = loaded.theme.preview || path.basename(loaded.previewPath);
    files.push([loaded.previewPath, path.join(destination, previewName)]);
  }
  for (const [source, target] of files) {
    await fs.copyFile(source, target);
    await fs.chmod(target, 0o600).catch(() => {});
  }
}

async function persistThemeSelection(sourceDir, activeThemeDir) {
  if (!activeThemeDir) throw new Error("The active macOS theme directory is unavailable");
  const source = await loadTheme(sourceDir, { fallbackToDefault: false });
  const target = path.resolve(activeThemeDir);
  const parent = path.dirname(target);
  const token = `${process.pid}-${Date.now().toString(36)}`;
  const staging = path.join(parent, `.${path.basename(target)}.switch-${token}`);
  const backup = path.join(parent, `.${path.basename(target)}.backup-${token}`);
  let movedCurrent = false;
  await fs.mkdir(parent, { recursive: true, mode: 0o700 });
  await fs.rm(staging, { recursive: true, force: true });
  await fs.rm(backup, { recursive: true, force: true });
  try {
    await copyThemeFiles(source, staging);
    await loadTheme(staging, { fallbackToDefault: false });
    if (await pathExists(target)) {
      await fs.rename(target, backup);
      movedCurrent = true;
    }
    try {
      await fs.rename(staging, target);
    } catch (error) {
      if (movedCurrent && !(await pathExists(target))) await fs.rename(backup, target).catch(() => {});
      throw error;
    }
    if (movedCurrent) await fs.rm(backup, { recursive: true, force: true });
    return source.theme;
  } finally {
    await fs.rm(staging, { recursive: true, force: true }).catch(() => {});
    if (await pathExists(target).catch(() => false)) {
      await fs.rm(backup, { recursive: true, force: true }).catch(() => {});
    }
  }
}

async function deliverThemeSwitchResult(session, params, delivery) {
  if (session.closed) return;
  const result = await session.send("Runtime.evaluate", {
    expression: `globalThis.__CODEX_DREAM_SKIN_STATE__?.completeThemeSwitch(${JSON.stringify(delivery)})`,
    contextId: params.executionContextId,
    awaitPromise: true,
    returnByValue: true,
    userGesture: false,
  });
  if (result.exceptionDetails) {
    const detail = result.exceptionDetails.exception?.description ?? result.exceptionDetails.text;
    throw new Error(`Renderer theme-switch delivery failed: ${detail}`);
  }
}

async function removeFromSession(session) {
  return session.evaluate(`(() => {
    window.__CODEX_DREAM_SKIN_DISABLED__ = true;
    const state = window.__CODEX_DREAM_SKIN_STATE__;
    try { state?.cleanup?.(); } catch {}
    document.documentElement?.classList.remove('codex-dream-skin');
    document.documentElement?.style.removeProperty('--dream-skin-art');
    document.documentElement?.style.removeProperty('--dream-skin-backdrop');
    document.documentElement?.style.removeProperty('--dream-skin-portrait');
    document.documentElement?.removeAttribute('data-dream-shell');
    document.documentElement?.removeAttribute('data-dream-art-tone');
    document.documentElement?.removeAttribute('data-dream-copy-align');
    document.documentElement?.removeAttribute('data-dream-tone');
    document.documentElement?.removeAttribute('data-dream-profile');
    document.documentElement?.removeAttribute('data-dream-home');
    document.documentElement?.removeAttribute('data-dream-skin');
    for (const name of [
      '--ds-bg', '--ds-panel', '--ds-panel-2', '--ds-green', '--ds-lime',
      '--ds-cyan', '--ds-purple', '--ds-text', '--ds-muted', '--ds-line',
      '--ds-accent-ink', '--dream-skin-hero-position', '--dream-skin-page-position',
      '--dream-skin-preview-position', '--dream-skin-copy-width', '--dream-skin-tone', '--dream-skin-hero-ink',
      '--dream-skin-hero-muted', '--dream-skin-hero-overlay', '--dream-skin-name',
      '--dream-skin-tagline', '--dream-skin-project-prefix', '--dream-skin-project-label',
      '--dream-skin-background', '--dream-skin-surface', '--dream-skin-surface-alt',
      '--dream-skin-accent', '--dream-skin-accent-alt', '--dream-skin-secondary',
      '--dream-skin-highlight', '--dream-skin-text', '--dream-skin-muted', '--dream-skin-line'
    ]) document.documentElement?.style.removeProperty(name);
    document.querySelectorAll('.dream-skin-home').forEach((node) => node.classList.remove('dream-skin-home'));
    document.querySelectorAll('.dream-skin-home-shell').forEach((node) => node.classList.remove('dream-skin-home-shell'));
    document.getElementById('codex-dream-skin-style')?.remove();
    document.getElementById('codex-dream-skin-chrome')?.remove();
    document.getElementById('codex-dream-skin-controls')?.remove();
    delete window.__CODEX_DREAM_SKIN_STATE__;
    return true;
  })()`);
}

async function verifyRemovedSession(session) {
  return session.evaluate(`(() =>
    !document.documentElement.classList.contains('codex-dream-skin') &&
    !document.documentElement.hasAttribute('data-dream-shell') &&
    !document.documentElement.hasAttribute('data-dream-art-tone') &&
    !document.documentElement.hasAttribute('data-dream-copy-align') &&
    !document.documentElement.hasAttribute('data-dream-tone') &&
    !document.documentElement.hasAttribute('data-dream-profile') &&
    !document.documentElement.hasAttribute('data-dream-home') &&
    !document.documentElement.hasAttribute('data-dream-skin') &&
    !document.querySelector('.dream-skin-home') &&
    !document.querySelector('.dream-skin-home-shell') &&
    !document.getElementById('codex-dream-skin-style') &&
    !document.getElementById('codex-dream-skin-chrome') &&
    !document.getElementById('codex-dream-skin-controls') &&
    !window.__CODEX_DREAM_SKIN_STATE__
  )()`);
}

async function verifySession(session) {
  return session.evaluate(`(() => {
    const result = {
      installed: document.documentElement.classList.contains('codex-dream-skin'),
      version: window.__CODEX_DREAM_SKIN_STATE__?.version ?? null,
      stylePresent: Boolean(document.getElementById('codex-dream-skin-style')),
      themeCount: window.__CODEX_DREAM_SKIN_STATE__?.themeCount ?? 0,
      addedLayoutNodes: Boolean(document.getElementById('codex-dream-skin-chrome') || document.getElementById('codex-dream-skin-controls')),
      mutatedNativeClasses: Boolean(document.querySelector('.dream-skin-home, .dream-skin-home-shell')),
    };
    result.pass = result.installed && result.version === ${JSON.stringify(SKIN_VERSION)} &&
      result.stylePresent && result.themeCount >= 1;
    return result;
  })()`);
}

async function waitForVerifiedSession(session, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastResult;
  while (Date.now() < deadline) {
    lastResult = await verifySession(session);
    if (lastResult.pass) return lastResult;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return lastResult;
}

async function capture(session, outputPath) {
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await session.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await session.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  const viewport = await session.evaluate("({ width: innerWidth, height: innerHeight })");
  await session.send("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x: Math.round(viewport.width * 0.64),
    y: Math.round(viewport.height * 0.62),
    button: "none",
  });
  await new Promise((resolve) => setTimeout(resolve, 300));
  const result = await session.send("Page.captureScreenshot", {
    format: "png",
    fromSurface: true,
    captureBeyondViewport: false,
  });
  await fs.writeFile(outputPath, Buffer.from(result.data, "base64"));
}

async function runOneShot(options) {
  const connected = options.mode === "remove"
    ? await connectRemovalTargets(options.port, options.timeoutMs)
    : await connectCodexTargets(options.port, options.timeoutMs);
  const loaded = (options.mode === "once" || options.reload) ? await loadPayload(options.themeDir) : null;
  const payload = loaded?.payload ?? null;
  const results = [];
  let screenshotCaptured = false;

  for (const { target, session, probe } of connected) {
    try {
      if (options.mode === "remove") await removeFromSession(session);
      else if (options.mode === "once") await applyToSession(session, payload);

      if (options.reload) {
        await session.send("Page.reload", { ignoreCache: true });
        await new Promise((resolve) => setTimeout(resolve, 1600));
        if (options.mode !== "remove") await applyToSession(session, payload);
      }

      const result = options.mode === "remove"
        ? await verifyRemovedSession(session)
        : await waitForVerifiedSession(session, options.timeoutMs);
      results.push({ targetId: target.id, title: target.title, url: target.url, probe, result });

      if (options.screenshot && !screenshotCaptured) {
        await capture(session, options.screenshot);
        screenshotCaptured = true;
      }
    } finally {
      session.close();
    }
  }

  console.log(JSON.stringify({ mode: options.mode, version: SKIN_VERSION, port: options.port, targets: results }, null, 2));
  const failed = results.length === 0 || results.some((item) => options.mode === "remove" ? item.result !== true : !item.result?.pass);
  if (failed) process.exitCode = 2;
}

async function runLocalThemeSwitch(options) {
  if (!options.themeDir) throw new Error("--switch-theme-id requires --theme-dir");
  const active = await loadTheme(options.themeDir, { fallbackToDefault: true });
  const catalog = await loadThemeCatalog(options.themeDir, active);
  const sourceDir = catalog.sources.get(options.switchThemeId);
  if (!sourceDir) throw new Error(`Theme not found in the macOS library: ${options.switchThemeId}`);
  await persistThemeSelection(sourceDir, options.themeDir);
  const switched = await loadTheme(options.themeDir, { fallbackToDefault: false });
  console.log(JSON.stringify({
    pass: true,
    version: SKIN_VERSION,
    themeId: switched.theme.id,
    themeName: switched.theme.name,
  }, null, 2));
}

async function runWatch(options) {
  let bundle = await loadPayload(options.themeDir);
  const sessions = new Map();
  const rejected = new Set();
  let switchQueue = Promise.resolve();
  let lastThemePoll = 0;
  let stopping = false;
  const stop = () => { stopping = true; };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  const applyBundleEverywhere = async (requestingSession = null) => {
    const ordered = [
      ...(requestingSession && !requestingSession.closed ? [requestingSession] : []),
      ...[...sessions.values()].filter((session) => session !== requestingSession && !session.closed),
    ];
    const failures = [];
    for (const session of ordered) {
      try {
        await applyToSession(session, bundle.payload);
      } catch (error) {
        failures.push({ session, error });
      }
    }
    const requestingFailure = failures.find((item) => item.session === requestingSession);
    if (requestingFailure) throw requestingFailure.error;
    for (const item of failures) {
      console.error(`[dream-skin] theme refresh failed for a renderer: ${item.error.message}`);
    }
  };

  const processThemeSwitch = async (requestingSession, params, request) => {
    const sourceDir = bundle.catalog.sources.get(request.themeId);
    if (!sourceDir) throw new Error("所选主题不在 macOS 本机主题库中");
    if (request.themeId === bundle.theme.id) {
      await deliverThemeSwitchResult(requestingSession, params, {
        requestId: request.requestId,
        themeId: request.themeId,
        ok: true,
      });
      return;
    }
    await persistThemeSelection(sourceDir, options.themeDir);
    bundle = await loadPayload(options.themeDir);
    await applyBundleEverywhere(requestingSession);
    console.log(`[dream-skin] switched active macOS theme to ${bundle.theme.id}`);
  };

  const attachThemeSwitchProvider = (session) => {
    session.on("Runtime.consoleAPICalled", (params) => {
      if (params.type !== "debug" || params.args?.[0]?.value !== THEME_SWITCH_MARKER ||
          typeof params.args?.[1]?.value !== "string") return;
      let request;
      try {
        request = JSON.parse(params.args[1].value);
      } catch {
        return;
      }
      if (typeof request?.requestId !== "string" || request.requestId.length < 1 || request.requestId.length > 128 ||
          typeof request?.themeId !== "string" || request.themeId.length < 1 || request.themeId.length > 80) return;
      switchQueue = switchQueue.then(async () => {
        try {
          await processThemeSwitch(session, params, request);
        } catch (error) {
          console.error(`[dream-skin] theme switch failed: ${error.message}`);
          await deliverThemeSwitchResult(session, params, {
            requestId: request.requestId,
            themeId: request.themeId,
            ok: false,
            error: String(error.message || error).slice(0, 240),
          }).catch((deliveryError) => {
            if (!session.closed) console.error(`[dream-skin] switch error delivery failed: ${deliveryError.message}`);
          });
        }
      });
    });
  };

  while (!stopping) {
    let targets = [];
    try {
      targets = await listAppTargets(options.port);
    } catch (error) {
      console.error(`[dream-skin] ${new Date().toISOString()} ${error.message}`);
      await new Promise((resolve) => setTimeout(resolve, 1000));
      continue;
    }

    const activeIds = new Set(targets.map((target) => target.id));
    for (const [id, session] of sessions) {
      if (!activeIds.has(id) || session.closed) {
        session.close();
        sessions.delete(id);
      }
    }

    for (const target of targets) {
      if (sessions.has(target.id)) continue;
      let session;
      try {
        session = await connectTarget(target, options.port);
        const probe = await probeSession(session);
        if (!probe?.codex) {
          session.close();
          if (!rejected.has(target.id)) {
            console.error(`[dream-skin] rejected non-Codex app target ${target.id}`);
            rejected.add(target.id);
          }
          continue;
        }
        rejected.delete(target.id);
        attachThemeSwitchProvider(session);
        session.on("Page.loadEventFired", () => {
          setTimeout(() => applyToSession(session, bundle.payload).catch((error) => {
            console.error(`[dream-skin] reinject failed: ${error.message}`);
          }), 250);
        });
        await applyToSession(session, bundle.payload);
        sessions.set(target.id, session);
        console.log(`[dream-skin] injected verified Codex target ${target.id} (${target.title || target.url})`);
      } catch (error) {
        session?.close();
        console.error(`[dream-skin] inject failed for ${target.id}: ${error.message}`);
      }
    }
    if (options.themeDir && Date.now() - lastThemePoll >= 2000) {
      lastThemePoll = Date.now();
      try {
        const current = await loadTheme(options.themeDir, { fallbackToDefault: true });
        const fingerprint = [
          current.theme.id,
          current.configStat.size,
          Math.trunc(current.configStat.mtimeMs),
          current.heroStat.size,
          Math.trunc(current.heroStat.mtimeMs),
          current.backgroundStat?.size ?? 0,
          Math.trunc(current.backgroundStat?.mtimeMs ?? 0),
          current.portraitStat?.size ?? 0,
          Math.trunc(current.portraitStat?.mtimeMs ?? 0),
        ].join(":");
        if (fingerprint !== bundle.fingerprint) {
          bundle = await loadPayload(options.themeDir);
          await applyBundleEverywhere();
          console.log(`[dream-skin] synchronized external macOS theme change (${bundle.theme.id})`);
        }
      } catch (error) {
        console.error(`[dream-skin] theme synchronization failed: ${error.message}`);
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 900));
  }

  for (const session of sessions.values()) session.close();
}

try {
  const options = parseArgs(process.argv.slice(2));
  if (options.mode === "check") {
    const loaded = await loadPayload(options.themeDir);
    console.log(JSON.stringify({
      pass: true,
      version: SKIN_VERSION,
      themeId: loaded.theme.id,
      themeName: loaded.theme.name,
      themePresentation: loaded.theme.presentation,
      themeCount: loaded.catalog.data.themes.length,
      catalogWarnings: loaded.catalog.warnings,
      imageBytes: loaded.imageBytes,
      payloadBytes: Buffer.byteLength(loaded.payload),
    }, null, 2));
  } else if (options.mode === "switch") await runLocalThemeSwitch(options);
  else if (options.mode === "watch") await runWatch(options);
  else await runOneShot(options);
} catch (error) {
  console.error(`[dream-skin] ${error.stack || error.message}`);
  process.exitCode = 1;
}
