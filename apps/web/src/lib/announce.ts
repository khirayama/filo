let region: HTMLElement | null = null;

// Screen readers only follow a live region that was there before its text, so
// one region lives as long as the page and every announcement goes through it.
export function initAnnouncer(): void {
  if (region) return;
  region = document.createElement("div");
  region.className = "fl-sr-only";
  region.setAttribute("role", "status");
  region.setAttribute("aria-live", "polite");
  document.body.append(region);
}

export function announce(message: string): void {
  if (!region || !message) return;
  // An added node is read even when it repeats the previous text.
  const line = document.createElement("p");
  line.textContent = message;
  region.append(line);
  window.setTimeout(() => line.remove(), 5000);
}
