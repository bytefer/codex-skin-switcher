import fs from "node:fs";

function read(path) {
  return fs.readFileSync(path, "utf8");
}

function extract(path, source, pattern) {
  const match = source.match(pattern);
  if (!match) throw new Error(`Unable to find the skin version in ${path}`);
  return match[1];
}

const macRustPath = "src-tauri/src/skin/macos.rs";
const macInjectorPath = "src-tauri/resources/skin-engine/macos/scripts/injector.mjs";
const windowsInjectorPath = "src-tauri/resources/skin-engine/windows/scripts/injector.mjs";
const windowsRendererPath = "src-tauri/resources/skin-engine/windows/assets/renderer-inject.js";

const macRustVersion = extract(macRustPath, read(macRustPath), /const SKIN_VERSION: &str = "([^"]+)";/);
const macInjectorVersion = extract(macInjectorPath, read(macInjectorPath), /const SKIN_VERSION = "([^"]+)";/);
const windowsInjectorVersion = extract(windowsInjectorPath, read(windowsInjectorPath), /const SKIN_VERSION = "([^"]+)";/);
const windowsRenderer = read(windowsRendererPath);

if (macRustVersion !== macInjectorVersion) {
  throw new Error(`macOS skin version mismatch: Rust ${macRustVersion}, injector ${macInjectorVersion}`);
}
if (macRustVersion !== windowsInjectorVersion) {
  throw new Error(`Skin version mismatch: macOS ${macRustVersion}, Windows ${windowsInjectorVersion}`);
}
if (!windowsRenderer.includes("const SKIN_VERSION = __DREAM_SKIN_VERSION_JSON__;")) {
  throw new Error("Windows renderer must receive its skin version from the injector payload");
}
if (!read(windowsInjectorPath).includes("__DREAM_SKIN_VERSION_JSON__")) {
  throw new Error("Windows injector does not provide a skin version to the renderer");
}

console.log(JSON.stringify({ pass: true, version: macRustVersion, windows: "injector-provided" }));
