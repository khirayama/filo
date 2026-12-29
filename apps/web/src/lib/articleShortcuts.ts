export type ArticleShortcut = "next" | "previous" | "open" | "external" | "read" | "list" | "bookmark" | "refresh" | "markAll";

type ShortcutKeyEvent = Pick<KeyboardEvent, "key" | "repeat" | "ctrlKey" | "altKey" | "metaKey" | "shiftKey">;

// Typing belongs to the field. A focused button or link keeps only the keys
// that press it, so J / K still work right after clicking a row's icon. Inside
// an open menu or popover, only its own keys work.
export function isShortcutIgnoredFor(target: Pick<Element, "closest"> | null, key: string): boolean {
  if (!target) return false;
  if (target.closest("input, textarea, select, [contenteditable]:not([contenteditable='false'])")) return true;
  if (target.closest("[role='menu'], [role='dialog']")) return true;
  return (key === "Enter" || key === " ") && target.closest("button, a[href]") !== null;
}

export function articleShortcut(event: ShortcutKeyEvent): ArticleShortcut | null {
  if (event.ctrlKey || event.altKey || event.metaKey) return null;
  const key = event.key.toLowerCase();
  if (event.shiftKey && key === "a") return event.repeat ? null : "markAll";
  if (event.shiftKey) return null;
  if (key === "j" || event.key === "ArrowDown") return "next";
  if (key === "k" || event.key === "ArrowUp") return "previous";
  if (event.repeat) return null;
  switch (key) {
    case "enter": case "o": return "open";
    case "v": return "external";
    case "m": return "read";
    case "s": return "list";
    case "b": return "bookmark";
    case "r": return "refresh";
    default: return null;
  }
}

// The digits follow the order of the sidebar.
export const NAVIGATION_SHORTCUTS = [
  { key: "1", to: "/articles", label: "全ての記事" },
  { key: "2", to: "/articles?readingList=1", label: "リーディングリスト" },
  { key: "3", to: "/articles?bookmarked=1", label: "ブックマーク" },
  { key: "4", to: "/subscriptions", label: "購読管理" },
  { key: "5", to: "/tags", label: "タグ管理" },
  { key: "6", to: "/status", label: "処理ステータス" },
  { key: "7", to: "/settings", label: "設定" },
] as const;

export type AppShortcut = { action: "navigate"; to: string } | { action: "help" } | { action: "back" };

// The keys that work on every signed-in screen.
export function appShortcut(event: ShortcutKeyEvent): AppShortcut | null {
  if (event.ctrlKey || event.altKey || event.metaKey || event.repeat) return null;
  if (event.key === "Escape") return { action: "back" };
  if (event.key === "?") return { action: "help" };
  if (event.shiftKey) return null;
  const destination = NAVIGATION_SHORTCUTS.find(({ key }) => key === event.key);
  return destination ? { action: "navigate", to: destination.to } : null;
}

const ENABLED_KEY = "filo:shortcuts";
const listeners = new Set<() => void>();

// Speech input and tremor can press single keys by accident, so they can be
// switched off on this device (WCAG 2.1.4). Escape is not one of them.
export function shortcutsEnabled(): boolean {
  try {
    return localStorage.getItem(ENABLED_KEY) !== "off";
  } catch {
    return true;
  }
}

export function setShortcutsEnabled(enabled: boolean): void {
  try {
    if (enabled) localStorage.removeItem(ENABLED_KEY);
    else localStorage.setItem(ENABLED_KEY, "off");
  } catch {
    // Without storage the shortcuts stay on.
  }
  listeners.forEach((listener) => listener());
}

export function subscribeShortcutsEnabled(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
