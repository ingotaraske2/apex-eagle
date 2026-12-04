export const THEME_KEYS = ["bg", "surface", "panel", "panelHi", "border", "borderSoft", "accent", "accentDim", "buy", "sell", "hold", "gold", "text", "textDim", "muted", "inst", "chart", "onAccent", "overlay", "overlaySoft"];
export const themeVariable = key => `--apex-${key.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}`;
export const themeColors = Object.fromEntries(THEME_KEYS.map(key => [key, `var(${themeVariable(key)})`]));

export function readTheme() {
  try { return globalThis.localStorage?.getItem("theme") === "light" ? "light" : "dark"; }
  catch { return "dark"; }
}

export function applyTheme(theme) {
  const selected = theme === "light" ? "light" : "dark";
  if (globalThis.document) {
    document.documentElement.dataset.theme = selected;
    document.documentElement.classList.remove("light-theme", "dark-theme");
  }
  try { globalThis.localStorage?.setItem("theme", selected); } catch { /* Private storage can be unavailable. */ }
  if (globalThis.window) window.dispatchEvent(new Event("apex-theme-change"));
}

// Canvas APIs need resolved colours; unlike HTML/SVG they cannot interpret var().
export function canvasTheme() {
  const styles = getComputedStyle(document.documentElement);
  return Object.fromEntries(THEME_KEYS.map(key => [key, styles.getPropertyValue(themeVariable(key)).trim()]));
}
