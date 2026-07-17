import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import net from "node:net";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const bundledThemesRoot = path.join(root, "themes");
const stateRoot = process.env.LOCALAPPDATA
  ? path.join(process.env.LOCALAPPDATA, "CodexDreamSkin")
  : null;
const statePath = stateRoot ? path.join(stateRoot, "state.json") : null;
const persistedThemesRoot = stateRoot ? path.join(stateRoot, "themes") : null;
const themeCacheRoot = stateRoot ? path.join(stateRoot, "theme-cache") : null;
const themeCacheCatalogPath = themeCacheRoot ? path.join(themeCacheRoot, "catalog.json") : null;
const ART_REQUEST_MARKER = "__CODEX_DREAM_SKIN_ART_REQUEST__";
const ART_BINDING = "__CODEX_DREAM_SKIN_ART_BINDING__";
const supportedVisualProfiles = new Set(["standard", "immersive"]);

const requiredPaletteKeys = [
  "accent", "accentStrong", "accentSoft", "accentFaint", "accentRgb",
  "highlight", "secondary", "ink", "inkRgb", "muted", "canvas",
  "sidebar", "surface", "surfaceSolid", "elevated", "control", "mainSurface",
  "line", "heavyLine", "grid", "shadowRgb", "codeBackground", "buttonText",
];

const requiredLayoutKeys = [
  "copyAlign", "copyWidth", "heroPosition", "pagePosition", "previewPosition",
  "bodyBackground", "heroOverlay", "pageOverlay", "homeOverlay",
  "titleColor", "titleShadow",
];

function imageMimeType(filename) {
  const extension = path.extname(filename).toLowerCase();
  if (extension === ".png") return "image/png";
  if (extension === ".jpg" || extension === ".jpeg") return "image/jpeg";
  if (extension === ".gif") return "image/gif";
  if (extension === ".webp") return "image/webp";
  throw new Error(`Unsupported theme image extension: ${extension || "(none)"}`);
}

function hexToRgb(value, fallback) {
  const match = /^#([0-9a-f]{6})$/i.exec(value || "");
  return match
    ? `${Number.parseInt(match[1].slice(0, 2), 16)}, ${Number.parseInt(match[1].slice(2, 4), 16)}, ${Number.parseInt(match[1].slice(4, 6), 16)}`
    : fallback;
}

function normalizeThemeManifest(raw) {
  const colors = raw.colors && typeof raw.colors === "object" ? raw.colors : {};
  const presentation = raw.presentation && typeof raw.presentation === "object" ? raw.presentation : {};
  const mode = presentation.tone === "dark" ? "dark" : "light";
  const accent = typeof colors.accent === "string" ? colors.accent : "#e8683b";
  const accentAlt = typeof colors.accentAlt === "string" ? colors.accentAlt : accent;
  const background = typeof colors.background === "string" ? colors.background : "#f6f0df";
  const panel = typeof colors.panel === "string" ? colors.panel : "#fffaf0";
  const panelAlt = typeof colors.panelAlt === "string" ? colors.panelAlt : panel;
  const ink = typeof colors.text === "string" ? colors.text : "#20284a";
  const muted = typeof colors.muted === "string" ? colors.muted : "#687081";
  const backgroundOnly = raw.backgroundOnly === true;
  return {
    ...raw,
    hero: backgroundOnly ? raw.background : raw.hero || raw.image,
    description: typeof raw.tagline === "string" ? raw.tagline : raw.name,
    brand: typeof raw.brandSubtitle === "string" ? raw.brandSubtitle : raw.name,
    mode,
    visualProfile: backgroundOnly ? "standard" : presentation.profile === "immersive" ? "immersive" : "standard",
    default: raw.default === true,
    palette: {
      accent,
      accentStrong: accentAlt,
      accentSoft: `color-mix(in srgb, ${accent} 16%, ${panel})`,
      accentFaint: `color-mix(in srgb, ${accent} 8%, transparent)`,
      accentRgb: hexToRgb(accent, "232, 104, 59"),
      highlight: typeof colors.highlight === "string" ? colors.highlight : accentAlt,
      secondary: typeof colors.secondary === "string" ? colors.secondary : accentAlt,
      ink,
      inkRgb: hexToRgb(ink, "32, 40, 74"),
      muted,
      canvas: background,
      sidebar: `color-mix(in srgb, ${panel} 82%, transparent)`,
      surface: `color-mix(in srgb, ${panel} 82%, transparent)`,
      surfaceSolid: panel,
      elevated: panelAlt,
      control: panelAlt,
      mainSurface: `color-mix(in srgb, ${background} 76%, transparent)`,
      line: typeof colors.line === "string" ? colors.line : "rgba(32, 40, 74, .16)",
      heavyLine: "rgba(32, 40, 74, .24)",
      grid: "rgba(32, 40, 74, .08)",
      shadowRgb: "32, 40, 74",
      codeBackground: panelAlt,
      buttonText: mode === "dark" ? "#17141b" : "#fff",
    },
    layout: {
      copyAlign: presentation.copyAlign === "right" ? "right" : "left",
      copyWidth: `${Number.isFinite(Number(presentation.copyWidth)) ? presentation.copyWidth : 42}%`,
      heroPosition: typeof presentation.heroPosition === "string" ? presentation.heroPosition : "center center",
      pagePosition: typeof presentation.pagePosition === "string" ? presentation.pagePosition : "center center",
      previewPosition: typeof presentation.previewPosition === "string" ? presentation.previewPosition : "center center",
      bodyBackground: background,
      heroOverlay: mode === "dark" ? "linear-gradient(90deg, rgba(15, 10, 18, .92), transparent)" : "linear-gradient(90deg, rgba(255, 250, 248, .94), transparent)",
      pageOverlay: mode === "dark" ? "linear-gradient(90deg, rgba(15, 10, 18, .86), rgba(15, 10, 18, .54))" : "linear-gradient(90deg, rgba(255, 250, 248, .86), rgba(255, 250, 248, .54))",
      homeOverlay: mode === "dark" ? "linear-gradient(180deg, rgba(15, 10, 18, .88), rgba(15, 10, 18, .68))" : "linear-gradient(180deg, rgba(255, 250, 248, .88), rgba(255, 250, 248, .68))",
      titleColor: ink,
      titleShadow: mode === "dark" ? "0 1px 0 rgba(0, 0, 0, .45)" : "0 1px 0 rgba(255, 255, 255, .88)",
    },
  };
}

function validateThemeManifest(manifest, directoryName, manifestPath) {
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    throw new Error(`Theme manifest must be an object: ${manifestPath}`);
  }
  if (manifest.schemaVersion !== 1) {
    throw new Error(`Unsupported theme schemaVersion in ${manifestPath}: ${manifest.schemaVersion}`);
  }
  if (manifest.id !== directoryName || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(manifest.id)) {
    throw new Error(`Theme id must be an ASCII slug matching its directory: ${manifestPath}`);
  }
  for (const key of ["name", "description", "brand", "hero"]) {
    if (typeof manifest[key] !== "string" || !manifest[key].trim()) {
      throw new Error(`Theme ${key} is required: ${manifestPath}`);
    }
  }
  if (manifest.mode !== "light" && manifest.mode !== "dark") {
    throw new Error(`Theme mode must be light or dark: ${manifestPath}`);
  }
  if (manifest.visualProfile !== undefined && !supportedVisualProfiles.has(manifest.visualProfile)) {
    throw new Error(`Theme visualProfile must be standard or immersive: ${manifestPath}`);
  }
  if (!Number.isFinite(manifest.order)) {
    throw new Error(`Theme order must be numeric: ${manifestPath}`);
  }
  for (const key of requiredPaletteKeys) {
    if (typeof manifest.palette?.[key] !== "string" || !manifest.palette[key].trim()) {
      throw new Error(`Theme palette.${key} is required: ${manifestPath}`);
    }
  }
  for (const key of requiredLayoutKeys) {
    if (typeof manifest.layout?.[key] !== "string" || !manifest.layout[key].trim()) {
      throw new Error(`Theme layout.${key} is required: ${manifestPath}`);
    }
  }
  if (!/^(left|right|top-left|top-right)$/.test(manifest.layout.copyAlign)) {
    throw new Error(`Theme layout.copyAlign is invalid: ${manifestPath}`);
  }
}

function resolveThemeAsset(themeDirectory, relativePath, manifestPath, label) {
  const assetPath = path.resolve(themeDirectory, relativePath);
  const relativeAssetPath = path.relative(themeDirectory, assetPath);
  if (!relativeAssetPath || relativeAssetPath.startsWith("..") || path.isAbsolute(relativeAssetPath)) {
    throw new Error(`Theme ${label} must stay inside its pack directory: ${manifestPath}`);
  }
  return assetPath;
}

function isMainCodexRendererTarget(item) {
  if (item?.type !== "page" || typeof item.url !== "string") return false;
  try {
    const url = new URL(item.url);
    return url.protocol === "app:" && url.hostname === "-" && url.pathname === "/index.html" &&
      !url.searchParams.has("initialRoute");
  } catch {
    return false;
  }
}

async function resolveThemesRoot() {
  if (persistedThemesRoot) {
    try {
      const entries = await fs.readdir(persistedThemesRoot, { withFileTypes: true });
      if (entries.some((entry) => entry.isDirectory())) return persistedThemesRoot;
    } catch {
      // A first install has no persistent theme library yet; use the package copy.
    }
  }
  return bundledThemesRoot;
}

async function readSelectedThemeId() {
  if (!statePath) return undefined;
  try {
    const state = JSON.parse((await fs.readFile(statePath, "utf8")).replace(/^\uFEFF/, ""));
    const themeId = state?.activeThemeId;
    if (themeId === null || themeId === undefined) return null;
    return typeof themeId === "string" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(themeId)
      ? themeId
      : null;
  } catch {
    // State is written by the desktop process. Preserve the current skin while
    // a transient partial write is being replaced.
    return undefined;
  }
}

async function loadThemeCatalog(themeRoot = null) {
  let runtimeCache = null;
  if (themeCacheCatalogPath) {
    try {
      runtimeCache = JSON.parse((await fs.readFile(themeCacheCatalogPath, "utf8")).replace(/^\uFEFF/, ""));
    } catch {
      // Missing or stale runtime caches safely fall back to the source artwork.
    }
  }

  const themesRoot = themeRoot ?? await resolveThemesRoot();
  const entries = await fs.readdir(themesRoot, { withFileTypes: true });
  const directories = entries.filter((entry) => entry.isDirectory()).sort((a, b) => a.name.localeCompare(b.name));
  if (!directories.length) throw new Error(`No Windows theme packs found under ${themesRoot}`);

  const themes = [];
  const artAssets = new Map();
  for (const directory of directories) {
    const themeDirectory = path.join(themesRoot, directory.name);
    const manifestPath = path.join(themeDirectory, "theme.json");
    let rawManifest;
    try {
      rawManifest = JSON.parse(await fs.readFile(manifestPath, "utf8"));
    } catch (error) {
      throw new Error(`Failed to read theme manifest ${manifestPath}: ${error.message}`);
    }
    const manifest = normalizeThemeManifest(rawManifest);
    validateThemeManifest(manifest, directory.name, manifestPath);

    const heroPath = resolveThemeAsset(themeDirectory, manifest.hero, manifestPath, "hero");
    const backgroundPath = manifest.background
      ? resolveThemeAsset(themeDirectory, manifest.background, manifestPath, "background")
      : heroPath;
    const portraitPath = manifest.portrait
      ? resolveThemeAsset(themeDirectory, manifest.portrait, manifestPath, "portrait")
      : null;
    const sourceStat = await fs.stat(heroPath);
    const backgroundStat = await fs.stat(backgroundPath);
    const portraitStat = portraitPath ? await fs.stat(portraitPath) : null;
    if (!backgroundStat.isFile() || (portraitStat && !portraitStat.isFile())) {
      throw new Error(`Theme artwork must be a file: ${manifestPath}`);
    }
    const cached = runtimeCache?.themes?.[manifest.id];
    let runtimeHeroPath = heroPath;
    let runtimeArt = null;
    if (cached && Number(cached.sourceLength) === sourceStat.size &&
      Math.abs(Number(cached.sourceMtimeMs) - sourceStat.mtimeMs) < 2) {
      const candidate = path.resolve(String(cached.runtimePath || ""));
      const relativeCachePath = themeCacheRoot ? path.relative(themeCacheRoot, candidate) : "..";
      const candidateAllowed = cached.optimized === true
        ? Boolean(relativeCachePath) && !relativeCachePath.startsWith("..") && !path.isAbsolute(relativeCachePath)
        : candidate === heroPath;
      if (candidateAllowed) {
        try {
          await fs.access(candidate);
          runtimeHeroPath = candidate;
          runtimeArt = {
            optimized: cached.optimized === true,
            width: Number(cached.runtimeWidth) || null,
            height: Number(cached.runtimeHeight) || null,
            sourceWidth: Number(cached.sourceWidth) || null,
            sourceHeight: Number(cached.sourceHeight) || null,
          };
        } catch {
          // Fall back to the source artwork if a cache entry was removed mid-launch.
        }
      }
    }
    themes.push({
      ...manifest,
      previewDataUrl: "",
      runtimeArt,
    });
    artAssets.set(manifest.id, {
      hero: { path: runtimeHeroPath, mime: imageMimeType(runtimeHeroPath) },
      background: { path: backgroundPath, mime: imageMimeType(backgroundPath) },
      portrait: portraitPath ? { path: portraitPath, mime: imageMimeType(portraitPath) } : null,
    });
  }

  themes.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  if (new Set(themes.map((theme) => theme.id)).size !== themes.length) {
    throw new Error("Windows theme pack ids must be unique.");
  }
  const defaults = themes.filter((theme) => theme.default === true);
  if (defaults.length > 1) throw new Error("Only one Windows theme pack may set default: true.");
  const defaultTheme = defaults[0] ?? themes[0];
  return {
    catalog: {
      defaultThemeId: defaultTheme.id,
      themes,
    },
    artAssets,
  };
}

const SKIN_VERSION = "1.0.0";
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);
const BROWSER_ID_PATTERN = /^[A-Za-z0-9._-]{1,200}$/;

class CdpIdentityMismatchError extends Error {}

function parseArgs(argv) {
  const options = {
    port: 9335,
    mode: "watch",
    timeoutMs: 30000,
    screenshot: null,
    reload: false,
    browserId: null,
    forcedThemeId: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--port") options.port = Number(argv[++i]);
    else if (arg === "--once") options.mode = "once";
    else if (arg === "--watch") options.mode = "watch";
    else if (arg === "--verify") options.mode = "verify";
    else if (arg === "--remove") options.mode = "remove";
    else if (arg === "--timeout-ms") options.timeoutMs = Number(argv[++i]);
    else if (arg === "--browser-id") options.browserId = argv[++i];
    else if (arg === "--theme-id") options.forcedThemeId = argv[++i];
    else if (arg === "--screenshot") options.screenshot = path.resolve(argv[++i]);
    else if (arg === "--reload") options.reload = true;
    else if (arg === "--self-test") options.mode = "self-test";
    else if (arg === "--check-payload") options.mode = "check-payload";
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!Number.isInteger(options.port) || options.port < 1024 || options.port > 65535) {
    throw new Error(`Invalid port: ${options.port}`);
  }
  if (!Number.isInteger(options.timeoutMs) || options.timeoutMs < 250 || options.timeoutMs > 120000) {
    throw new Error(`Invalid timeout: ${options.timeoutMs}`);
  }
  if (options.browserId !== null && !BROWSER_ID_PATTERN.test(options.browserId)) {
    throw new Error(`Invalid browser ID: ${options.browserId}`);
  }
  if (options.forcedThemeId !== null && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(options.forcedThemeId)) {
    throw new Error(`Invalid theme ID: ${options.forcedThemeId}`);
  }
  if (["watch", "once", "verify", "remove"].includes(options.mode) && !options.browserId) {
    throw new Error(`--browser-id is required in ${options.mode} mode`);
  }
  return options;
}

function validatedDebuggerUrl(target, port) {
  const url = new URL(target.webSocketDebuggerUrl);
  const pathIsValid = /^\/devtools\/(?:page|browser)\/[A-Za-z0-9._-]{1,200}$/.test(url.pathname);
  if (url.protocol !== "ws:" || !LOOPBACK_HOSTS.has(url.hostname) || Number(url.port) !== port ||
      url.username || url.password || url.search || url.hash || !pathIsValid) {
    throw new Error("Rejected a CDP WebSocket URL outside the allowed loopback endpoint shape");
  }
  return url.href;
}

function browserIdFromVersion(version, port) {
  const url = validatedDebuggerUrl(version, port);
  const parsed = new URL(url);
  const match = parsed.pathname.match(/^\/devtools\/browser\/([A-Za-z0-9._-]{1,200})$/);
  if (!match || parsed.search || parsed.hash || !BROWSER_ID_PATTERN.test(match[1])) {
    throw new Error("Rejected an invalid CDP browser identity URL");
  }
  return match[1];
}

function isValidCdpPageTarget(item, port) {
  if (item?.type !== "page" || !item.url?.startsWith("app://") || typeof item.id !== "string" ||
      !BROWSER_ID_PATTERN.test(item.id) || !item.webSocketDebuggerUrl) return false;
  try {
    const debuggerUrl = new URL(validatedDebuggerUrl(item, port));
    return debuggerUrl.pathname === `/devtools/page/${item.id}`;
  } catch {
    return false;
  }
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
      const timeout = setTimeout(() => {
        try { this.ws.close(); } catch {}
        reject(new Error("CDP WebSocket open timed out"));
      }, 5000);
      this.ws.addEventListener("open", () => { clearTimeout(timeout); resolve(); }, { once: true });
      this.ws.addEventListener("error", () => { clearTimeout(timeout); reject(new Error("CDP WebSocket open failed")); }, { once: true });
    });
    this.ws.addEventListener("message", (event) => this.onMessage(event));
    this.ws.addEventListener("error", () => this.close());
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
    let message;
    try {
      message = JSON.parse(String(event.data));
    } catch {
      this.close();
      return;
    }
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
      try {
        this.ws.send(JSON.stringify({ id, method, params }));
      } catch (error) {
        clearTimeout(timeout);
        this.pending.delete(id);
        reject(error);
      }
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
    for (const waiter of this.pending.values()) {
      clearTimeout(waiter.timeout);
      waiter.reject(new Error("CDP session closed"));
    }
    this.pending.clear();
    if (!this.closed) {
      try { this.ws.close(); } catch {}
    }
    this.closed = true;
  }
}

class BrowserIdentityAnchor {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.closed = false;
    this.ws.addEventListener("close", () => { this.closed = true; });
    this.ws.addEventListener("error", () => {
      this.closed = true;
      try { this.ws.close(); } catch {}
    });
  }

  async open() {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.close();
        reject(new Error("CDP browser identity WebSocket open timed out"));
      }, 5000);
      this.ws.addEventListener("open", () => { clearTimeout(timeout); resolve(); }, { once: true });
      this.ws.addEventListener("error", () => {
        clearTimeout(timeout);
        reject(new Error("CDP browser identity WebSocket open failed"));
      }, { once: true });
      this.ws.addEventListener("close", () => {
        clearTimeout(timeout);
        reject(new Error("CDP browser identity WebSocket closed during startup"));
      }, { once: true });
    });
    if (this.closed) throw new Error("CDP browser identity WebSocket is already closed");
    return this;
  }

  close() {
    if (!this.closed) {
      try { this.ws.close(); } catch {}
    }
    this.closed = true;
  }
}

async function fetchCdpJson(port, resource) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2000);
  try {
    const response = await fetch(`http://127.0.0.1:${port}${resource}`, {
      redirect: "error",
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timeout);
  }
}

async function listAppTargets(port, expectedBrowserId = null) {
  const targets = await fetchCdpJson(port, "/json/list");
  if (!Array.isArray(targets)) throw new Error("CDP target list is not an array");
  if (expectedBrowserId) {
    const version = await fetchCdpJson(port, "/json/version");
    const actualBrowserId = browserIdFromVersion(version, port);
    if (actualBrowserId !== expectedBrowserId) {
      throw new CdpIdentityMismatchError(
        `CDP browser identity changed from ${expectedBrowserId} to ${actualBrowserId}`,
      );
    }
  }
  return targets.filter((item) => isValidCdpPageTarget(item, port));
}

async function connectBrowserIdentityAnchor(port, expectedBrowserId) {
  const version = await fetchCdpJson(port, "/json/version");
  const actualBrowserId = browserIdFromVersion(version, port);
  if (actualBrowserId !== expectedBrowserId) {
    throw new CdpIdentityMismatchError(
      `CDP browser identity changed from ${expectedBrowserId} to ${actualBrowserId}`,
    );
  }
  return new BrowserIdentityAnchor(validatedDebuggerUrl(version, port)).open();
}

async function loadInjectionBundle(forcedThemeId = null, themeRoot = null) {
  const [css, template, themeBundle] = await Promise.all([
    fs.readFile(path.join(root, "assets", "dream-skin.css"), "utf8"),
    fs.readFile(path.join(root, "assets", "renderer-inject.js"), "utf8"),
    loadThemeCatalog(themeRoot),
  ]);
  if (forcedThemeId && !themeBundle.catalog.themes.some((theme) => theme.id === forcedThemeId)) {
    throw new Error(`Unknown theme ID: ${forcedThemeId}`);
  }
  const catalog = forcedThemeId ? { ...themeBundle.catalog, forcedThemeId } : themeBundle.catalog;
  const serializedCatalog = JSON.stringify(catalog);
  const bundleId = createHash("sha256")
    .update(css)
    .update("\0")
    .update(template)
    .update("\0")
    .update(serializedCatalog)
    .update("\0")
    .update(SKIN_VERSION)
    .digest("hex")
    .slice(0, 16);
  const payload = template
    .replace("__DREAM_CSS_JSON__", JSON.stringify(css))
    .replace("__DREAM_THEMES_JSON__", serializedCatalog)
    .replace("__DREAM_BUNDLE_ID_JSON__", JSON.stringify(bundleId))
    .replace("__DREAM_SKIN_VERSION_JSON__", JSON.stringify(SKIN_VERSION));
  return { payload, artAssets: themeBundle.artAssets, bundleId };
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
      markers,
      codex: location.protocol === 'app:' && markers.shell && markers.sidebar && (markers.composer || markers.main),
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
      const targets = await listAppTargets(port, options.browserId);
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
      if (error instanceof CdpIdentityMismatchError) throw error;
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 350));
  }
  throw new Error(`No verified Codex renderer on 127.0.0.1:${port}: ${lastError?.message ?? "timed out"}`);
}

async function applyToSession(session, payload) {
  return session.evaluate(payload);
}

async function provideThemeArt(session, artAssets, requestText, executionContextId) {
  let request;
  try {
    request = JSON.parse(requestText);
  } catch {
    return;
  }
  if (typeof request?.requestId !== "string" || request.requestId.length > 128 ||
      typeof request?.themeId !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(request.themeId)) {
    return;
  }
  const asset = artAssets.get(request.themeId);
  if (!asset) return;
  const [hero, background, portrait] = await Promise.all([
    fs.readFile(asset.hero.path),
    fs.readFile(asset.background.path),
    asset.portrait ? fs.readFile(asset.portrait.path) : Promise.resolve(null),
  ]);
  const delivery = {
    requestId: request.requestId,
    themeId: request.themeId,
    artDataUrl: `data:${asset.hero.mime};base64,${hero.toString("base64")}`,
    backgroundDataUrl: `data:${asset.background.mime};base64,${background.toString("base64")}`,
    portraitDataUrl: portrait && asset.portrait ? `data:${asset.portrait.mime};base64,${portrait.toString("base64")}` : "",
  };
  const result = await session.send("Runtime.evaluate", {
    expression: `globalThis.__CODEX_DREAM_SKIN_STATE__?.provideArt(${JSON.stringify(delivery)})`,
    contextId: executionContextId,
    awaitPromise: true,
    returnByValue: true,
    userGesture: false,
  });
  if (result.exceptionDetails) {
    const detail = result.exceptionDetails.exception?.description ?? result.exceptionDetails.text;
    throw new Error(`Renderer artwork delivery failed: ${detail}`);
  }
  if (result.result?.value === true) {
    console.log(`[dream-skin] delivered runtime artwork ${request.themeId} (${Math.ceil((hero.length + background.length + (portrait?.length ?? 0)) / 1024)} KB)`);
  }
}

async function attachArtProvider(session, getArtAssets) {
  // A Runtime binding avoids depending on console-event delivery, which is
  // intermittent for background Windows Store renderer targets. The console
  // listener remains as a compatibility fallback during engine upgrades.
  await session.send("Runtime.addBinding", { name: ART_BINDING });
  session.on("Runtime.bindingCalled", (params) => {
    if (params.name !== ART_BINDING || typeof params.payload !== "string") return;
    provideThemeArt(session, getArtAssets(), params.payload, params.executionContextId).catch((error) => {
      if (!session.closed) console.error(`[dream-skin] artwork delivery failed: ${error.message}`);
    });
  });
  session.on("Runtime.consoleAPICalled", (params) => {
    if (params.type !== "debug" || params.args?.[0]?.value !== ART_REQUEST_MARKER ||
        typeof params.args?.[1]?.value !== "string") return;
    provideThemeArt(session, getArtAssets(), params.args[1].value, params.executionContextId).catch((error) => {
      if (!session.closed) console.error(`[dream-skin] artwork delivery failed: ${error.message}`);
    });
  });
}

async function removeFromSession(session) {
  return session.evaluate(`(() => {
    window.__CODEX_DREAM_SKIN_DISABLED__ = true;
    const state = window.__CODEX_DREAM_SKIN_STATE__;
    if (state?.cleanup) return state.cleanup();
    document.documentElement?.classList.remove('codex-dream-skin');
    document.documentElement?.classList.remove('dream-home-active');
    document.documentElement?.style.removeProperty('--dream-art');
    document.documentElement?.style.removeProperty('--dream-art-preview');
    document.documentElement?.removeAttribute('data-dream-skin');
    document.documentElement?.removeAttribute('data-dream-mode');
    document.documentElement?.removeAttribute('data-dream-copy');
    document.documentElement?.removeAttribute('data-dream-profile');
    document.querySelectorAll('.dream-home').forEach((node) => node.classList.remove('dream-home'));
    document.querySelectorAll('.dream-home-shell').forEach((node) => node.classList.remove('dream-home-shell'));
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
    !document.documentElement.style.getPropertyValue('--dream-art') &&
    !document.documentElement.style.getPropertyValue('--dream-art-preview') &&
    !document.documentElement.hasAttribute('data-dream-skin') &&
    !document.documentElement.hasAttribute('data-dream-mode') &&
    !document.documentElement.hasAttribute('data-dream-copy') &&
    !document.querySelector('.dream-home') &&
    !document.querySelector('.dream-home-shell') &&
    !document.getElementById('codex-dream-skin-style') &&
    !document.getElementById('codex-dream-skin-chrome') &&
    !document.getElementById('codex-dream-skin-controls') &&
    !window.__CODEX_DREAM_SKIN_STATE__
  )()`);
}

async function verifySession(session) {
  return session.evaluate(`(() => {
    const box = (node) => {
      if (!node) return null;
      const r = node.getBoundingClientRect();
      return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) };
    };
    const home = document.querySelector('.dream-home');
    const mainSurface = document.querySelector('main.main-surface') || document.querySelector('main');
    const suggestions = home?.querySelector('.group\\\\/home-suggestions') ?? null;
    const cards = suggestions ? [...suggestions.querySelectorAll('button')].map(box) : [];
    const themeTrigger = document.querySelector('.dream-theme-trigger');
    const themePanel = document.querySelector('.dream-theme-panel');
    const mainBackgroundImage = mainSurface ? getComputedStyle(mainSurface).backgroundImage : '';
    const heroNode = home?.firstElementChild?.firstElementChild?.firstElementChild ?? null;
    const heroBackgroundImage = heroNode ? getComputedStyle(heroNode).backgroundImage : '';
    const result = {
      installed: document.documentElement.classList.contains('codex-dream-skin'),
      version: window.__CODEX_DREAM_SKIN_STATE__?.version ?? null,
      expectedVersion: ${JSON.stringify(SKIN_VERSION)},
      bundleId: window.__CODEX_DREAM_SKIN_STATE__?.bundleId ?? null,
      themeId: window.__CODEX_DREAM_SKIN_STATE__?.themeId ?? null,
      themeMode: document.documentElement.dataset.dreamMode ?? null,
      visualProfile: document.documentElement.dataset.dreamProfile ?? null,
      themeCount: window.__CODEX_DREAM_SKIN_STATE__?.themes?.length ?? 0,
      stylePresent: Boolean(document.getElementById('codex-dream-skin-style')),
      chromePresent: Boolean(document.getElementById('codex-dream-skin-chrome')),
      chromePointerEvents: getComputedStyle(document.getElementById('codex-dream-skin-chrome') || document.body).pointerEvents,
      themeControlsPresent: Boolean(document.getElementById('codex-dream-skin-controls')),
      themeTriggerPresent: Boolean(themeTrigger),
      themeTriggerPointerEvents: themeTrigger ? getComputedStyle(themeTrigger).pointerEvents : null,
      themePanelPresent: Boolean(themePanel),
      pageBackgroundPresent: mainBackgroundImage.includes('data:') || mainBackgroundImage.includes('blob:'),
      fullArtworkLoaded: window.__CODEX_DREAM_SKIN_STATE__?.fullArtworkLoaded === true,
      runtimeArtwork: window.__CODEX_DREAM_SKIN_STATE__?.runtimeArtwork ?? null,
      homePresent: Boolean(home),
      suggestionsPresent: Boolean(suggestions),
      hero: box(heroNode),
      heroArtworkPresent: heroBackgroundImage.includes('data:') || heroBackgroundImage.includes('blob:'),
      cards,
      composer: box(document.querySelector('.composer-surface-chrome')),
      sidebar: box(document.querySelector('aside.app-shell-left-panel')),
      viewport: { width: innerWidth, height: innerHeight },
      documentOverflow: {
        x: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        y: document.documentElement.scrollHeight > document.documentElement.clientHeight,
      },
    };
    result.pass = result.installed && result.version === result.expectedVersion &&
      result.stylePresent && result.chromePresent &&
      result.chromePointerEvents === 'none' && result.themeControlsPresent && result.themeTriggerPresent &&
      result.themeTriggerPointerEvents === 'auto' && result.themePanelPresent && result.themeCount >= 1 &&
      Boolean(result.themeId) && result.pageBackgroundPresent && Boolean(result.composer) && Boolean(result.sidebar) &&
      (!result.homePresent || (Boolean(result.hero) && result.heroArtworkPresent && result.fullArtworkLoaded &&
        (!result.suggestionsPresent || (result.cards.length >= 2 && result.cards.length <= 4))));
    return result;
  })()`);
}

async function waitForVerifiedSession(session, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastResult;
  let lastError;
  while (Date.now() < deadline) {
    try {
      lastResult = await verifySession(session);
      lastError = null;
      if (lastResult.pass) return lastResult;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (!lastResult && lastError) throw lastError;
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
  const connected = await connectCodexTargets(options.port, options.timeoutMs);
  const bundle = (options.mode === "once" || options.reload) ? await loadInjectionBundle(options.forcedThemeId) : null;
  const results = [];
  let screenshotCaptured = false;
  try {
    for (const { target, session, probe } of connected) {
      try {
        let application = null;
        if (bundle) await attachArtProvider(session, () => bundle.artAssets);
        if (options.mode === "remove") await removeFromSession(session);
        else if (options.mode === "once") application = await applyToSession(session, bundle.payload);
        if (options.mode === "once") {
          await new Promise((resolve) => setTimeout(resolve, 850));
        }
        if (options.reload) {
          await session.send("Page.reload", { ignoreCache: true });
          await new Promise((resolve) => setTimeout(resolve, 1600));
          if (options.mode !== "remove") application = await applyToSession(session, bundle.payload);
        }
        const verified = options.mode === "remove"
          ? await verifyRemovedSession(session)
          : (options.reload || options.mode === "once" || options.mode === "verify")
            ? await waitForVerifiedSession(session, options.timeoutMs)
            : await verifySession(session);
        results.push({ targetId: target.id, markers: probe.markers, application, result: verified });
        if (options.screenshot && !screenshotCaptured) {
          await capture(session, options.screenshot);
          screenshotCaptured = true;
        }
      } finally {
        session.close();
      }
    }
  } finally {
    for (const { session } of connected) session.close();
  }
  console.log(JSON.stringify({ mode: options.mode, port: options.port, targets: results }, null, 2));
  const failed = results.length === 0 || results.some((item) =>
    options.mode === "remove" ? item.result !== true : !item.result?.pass);
  if (failed) process.exitCode = 2;
}

async function acquireWatchLock(port) {
  const lockPath = `\\\\.\\pipe\\codex-dream-skin-injector-${port}`;
  const deadline = Date.now() + 5000;
  let lastError = null;
  while (Date.now() < deadline) {
    const server = net.createServer((socket) => socket.destroy());
    try {
      await new Promise((resolve, reject) => {
        const onError = (error) => {
          server.removeListener("listening", onListening);
          reject(error);
        };
        const onListening = () => {
          server.removeListener("error", onError);
          resolve();
        };
        server.once("error", onError);
        server.once("listening", onListening);
        server.listen(lockPath);
      });
      return server;
    } catch (error) {
      try { server.close(); } catch {}
      lastError = error;
      if (error?.code !== "EADDRINUSE") throw error;
      // Windows can keep a just-terminated injector's named pipe briefly, so
      // wait for it to be released during engine recovery or replacement.
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  throw new Error(`Another Dream Skin injector is already watching port ${port}: ${lastError?.message ?? "lock timeout"}`);
}

async function runWatch(options) {
  const watchLock = await acquireWatchLock(options.port);
  const sessions = new Map();
  const targetFailures = new Map();
  let identityAnchor = null;
  let stopping = false;
  let listFailures = 0;
  let lastListErrorLogAt = 0;
  const stop = () => { stopping = true; };
  const rejectTarget = (target, baseDelayMs, error = null) => {
    const previous = targetFailures.get(target.id) ?? { failures: 0, lastLogAt: 0 };
    const failures = previous.failures + 1;
    const delayMs = Math.min(30000, baseDelayMs * (2 ** Math.min(failures - 1, 4)));
    const now = Date.now();
    if (error && (failures === 1 || now - previous.lastLogAt >= 30000)) {
      console.error(`[dream-skin] inject failed for ${target.id}: ${error.message}; retrying in ${delayMs}ms`);
      previous.lastLogAt = now;
    }
    targetFailures.set(target.id, { failures, lastLogAt: previous.lastLogAt, until: now + delayMs });
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  try {
    identityAnchor = await connectBrowserIdentityAnchor(options.port, options.browserId);
    let selectedThemeId = options.forcedThemeId ?? await readSelectedThemeId() ?? null;
    let bundle = await loadInjectionBundle(selectedThemeId);
    while (!stopping) {
      if (identityAnchor.closed) {
        console.error("[dream-skin] original CDP browser identity closed; watcher is stopping instead of reconnecting");
        process.exitCode = 3;
        break;
      }

      let targets = [];
      try {
        targets = await listAppTargets(options.port, options.browserId);
        listFailures = 0;
      } catch (error) {
        if (error instanceof CdpIdentityMismatchError) {
          console.error(`[dream-skin] ${error.message}; watcher is stopping`);
          process.exitCode = 3;
          break;
        }
        listFailures += 1;
        const retryMs = Math.min(10000, 1000 * (2 ** Math.min(listFailures - 1, 4)));
        if (listFailures === 1 || Date.now() - lastListErrorLogAt >= 30000) {
          console.error(`[dream-skin] ${new Date().toISOString()} ${error.message}; retrying in ${retryMs}ms`);
          lastListErrorLogAt = Date.now();
        }
        await new Promise((resolve) => setTimeout(resolve, retryMs));
        continue;
      }

      const activeIds = new Set(targets.map((target) => target.id));
      for (const id of targetFailures.keys()) {
        if (!activeIds.has(id)) targetFailures.delete(id);
      }
      for (const [id, session] of sessions) {
        if (!activeIds.has(id) || session.closed) {
          session.close();
          sessions.delete(id);
          targetFailures.delete(id);
        }
      }

      if (!options.forcedThemeId) {
        const nextThemeId = await readSelectedThemeId();
        if (nextThemeId !== undefined && nextThemeId !== selectedThemeId) {
          try {
            const nextBundle = await loadInjectionBundle(nextThemeId);
            selectedThemeId = nextThemeId;
            bundle = nextBundle;
            for (const [id, session] of sessions) {
              try {
                await applyToSession(session, bundle.payload);
              } catch (error) {
                console.error(`[dream-skin] live theme update failed for ${id}: ${error.message}`);
                session.close();
                sessions.delete(id);
              }
            }
            console.log(`[dream-skin] active theme ${selectedThemeId ?? bundle.bundleId}`);
          } catch (error) {
            console.error(`[dream-skin] selected theme update rejected: ${error.message}`);
          }
        }
      }

      for (const target of targets) {
        if (identityAnchor.closed) break;
        if (sessions.has(target.id)) continue;
        if ((targetFailures.get(target.id)?.until ?? 0) > Date.now()) continue;

        let session;
        try {
          session = await connectTarget(target, options.port);
          if (identityAnchor.closed) throw new CdpIdentityMismatchError("Original CDP browser identity closed");
          const probe = await probeSession(session);
          if (!probe?.codex) {
            rejectTarget(target, 5000);
            session.close();
            continue;
          }

          await attachArtProvider(session, () => bundle.artAssets);
          let lastReinjectErrorLogAt = 0;
          session.on("Page.loadEventFired", () => {
            setTimeout(() => applyToSession(session, bundle.payload).catch((error) => {
              if (Date.now() - lastReinjectErrorLogAt >= 30000) {
                console.error(`[dream-skin] reinject failed for ${target.id}: ${error.message}`);
                lastReinjectErrorLogAt = Date.now();
              }
            }), 250);
          });

          if (identityAnchor.closed) throw new CdpIdentityMismatchError("Original CDP browser identity closed");
          const application = await applyToSession(session, bundle.payload);
          sessions.set(target.id, session);
          targetFailures.delete(target.id);
          const action = application?.reused ? "reused" : "injected";
          console.log(`[dream-skin] ${action} target ${target.id}; bundle ${bundle.bundleId}`);
        } catch (error) {
          session?.close();
          if (identityAnchor.closed || error instanceof CdpIdentityMismatchError) {
            process.exitCode = 3;
            stopping = true;
            break;
          }
          rejectTarget(target, 2500, error);
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 1200));
    }
  } finally {
    identityAnchor?.close();
    for (const session of sessions.values()) session.close();
    await new Promise((resolve) => watchLock.close(resolve));
  }
}

const options = parseArgs(process.argv.slice(2));
if (options.mode === "self-test") {
  const valid = validatedDebuggerUrl({ webSocketDebuggerUrl: `ws://127.0.0.1:${options.port}/devtools/page/test` }, options.port);
  const browserId = browserIdFromVersion({
    webSocketDebuggerUrl: `ws://127.0.0.1:${options.port}/devtools/browser/test-browser`,
  }, options.port);
  const invalid = [
    "ws://example.com/devtools/page/test",
    `ws://127.0.0.1:${options.port + 1}/devtools/page/test`,
    `wss://127.0.0.1:${options.port}/devtools/page/test`,
    `ws://user@127.0.0.1:${options.port}/devtools/page/test`,
    `ws://127.0.0.1:${options.port}/unexpected/test`,
    `ws://127.0.0.1:${options.port}/devtools/page/test?query=1`,
  ];
  for (const value of invalid) {
    let rejected = false;
    try { validatedDebuggerUrl({ webSocketDebuggerUrl: value }, options.port); } catch { rejected = true; }
    if (!rejected) throw new Error(`CDP URL validation accepted an unsafe URL: ${value}`);
  }
  const invalidBrowserUrls = [
    `ws://127.0.0.1:${options.port}/devtools/page/not-a-browser`,
    `ws://127.0.0.1:${options.port}/devtools/browser/bad%20id`,
    `ws://127.0.0.1:${options.port}/devtools/browser/test?query=1`,
  ];
  for (const value of invalidBrowserUrls) {
    let rejected = false;
    try { browserIdFromVersion({ webSocketDebuggerUrl: value }, options.port); } catch { rejected = true; }
    if (!rejected) throw new Error(`Browser identity validation accepted an unsafe URL: ${value}`);
  }
  const validPageTarget = {
    id: "page-test",
    type: "page",
    url: "app://codex/",
    webSocketDebuggerUrl: `ws://127.0.0.1:${options.port}/devtools/page/page-test`,
  };
  const invalidPageTargets = [
    { ...validPageTarget, webSocketDebuggerUrl: `ws://127.0.0.1:${options.port}/devtools/browser/page-test` },
    { ...validPageTarget, id: "other-page" },
    { ...validPageTarget, id: 123 },
    { ...validPageTarget, type: "other" },
  ];
  if (!valid || browserId !== "test-browser" || !isValidCdpPageTarget(validPageTarget, options.port) ||
      invalidPageTargets.some((item) => isValidCdpPageTarget(item, options.port))) {
    throw new Error("CDP URL and target validation self-test failed");
  }
  console.log(JSON.stringify({ pass: true, version: SKIN_VERSION, test: "loopback-cdp-validation" }));
} else if (options.mode === "check-payload") {
  const bundle = await loadInjectionBundle(null, bundledThemesRoot);
  const { payload } = bundle;
  if (payload.includes("__DREAM_CSS_JSON__") || payload.includes("__DREAM_THEMES_JSON__") ||
      payload.includes("__DREAM_BUNDLE_ID_JSON__") || payload.includes("__DREAM_SKIN_VERSION_JSON__")) {
    throw new Error("Payload placeholders were not fully replaced");
  }
  if (!payload.includes(`const SKIN_VERSION = ${JSON.stringify(SKIN_VERSION)};`)) {
    throw new Error("Payload version did not match the injector version");
  }
  console.log(JSON.stringify({
    pass: true,
    version: SKIN_VERSION,
    bundleId: bundle.bundleId,
    payloadBytes: Buffer.byteLength(payload),
    themeCount: bundle.artAssets.size,
  }));
} else if (options.mode === "watch") await runWatch(options);
else await runOneShot(options);
