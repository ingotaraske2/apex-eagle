import { useEffect, useState } from "react";
import { applyTheme, readTheme } from "./theme.mjs";

export default function ThemeToggle({ floating = false }) {
  const [theme, setTheme] = useState(readTheme);
  useEffect(() => applyTheme(theme), [theme]);
  const light = theme === "light";
  return <button id="theme-toggle" type="button" className={`theme-toggle${floating ? " theme-toggle--floating" : ""}`}
    aria-label={`Switch to ${light ? "dark" : "light"} mode`} aria-pressed={light}
    onClick={() => setTheme(light ? "dark" : "light")}>
    <span aria-hidden="true">{light ? "☾" : "☀"}</span>{light ? "Dark mode" : "Light mode"}
  </button>;
}
