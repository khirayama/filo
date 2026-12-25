export type Theme = "light" | "dark" | "system";

const STORAGE_KEY = "filo:theme";
const darkScheme = window.matchMedia("(prefers-color-scheme: dark)");

// Mirrors settings.theme onto <html data-theme=…> so the CSS variables in
// global.css switch palettes. "system" removes the attribute and lets the
// prefers-color-scheme media query decide.
export function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  if (theme === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", theme);
  updateThemeColor();
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // private mode etc.; theme still applies for this session
  }
}

// The browser chrome follows the page; "system" also follows the OS while open.
function updateThemeColor(): void {
  const theme = document.documentElement.getAttribute("data-theme");
  const dark = theme === "dark" || (theme !== "light" && darkScheme.matches);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#16181c" : "#ffffff");
}

// Applies the last known theme before settings load, to avoid a flash.
export function applyStoredTheme(): void {
  updateThemeColor();
  darkScheme.addEventListener("change", updateThemeColor);
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(STORAGE_KEY);
  } catch {
    return;
  }
  if (stored === "light" || stored === "dark" || stored === "system") applyTheme(stored);
}
