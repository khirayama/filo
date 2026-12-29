const FOCUSABLE = "button, a[href], input, select, textarea, summary, [tabindex]:not([tabindex='-1'])";

export const PAGE_TITLE_ID = "filo-page-title";

// Looked up when needed: the controls of an open dialog come and go.
export function focusableElements(container: Element | null | undefined): HTMLElement[] {
  if (!container) return [];
  return [...container.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (element) => !element.matches(":disabled") && element.checkVisibility({ visibilityProperty: true }),
  );
}

// Keeps Tab inside a modal, also when the focus has fallen out of it.
export function trapTab(event: KeyboardEvent, container: Element | null): void {
  if (event.key !== "Tab" || !container) return;
  const elements = focusableElements(container);
  const first = elements[0];
  const last = elements[elements.length - 1];
  if (!first || !last) {
    event.preventDefault();
    return;
  }
  const active = document.activeElement;
  const outside = !container.contains(active);
  if (event.shiftKey ? outside || active === first : outside || active === last) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
}

// The focus falls to the body when the element holding it goes away.
export function isFocusLost(): boolean {
  return document.activeElement === null || document.activeElement === document.body;
}

export function focusPageTitle(): void {
  document.getElementById(PAGE_TITLE_ID)?.focus({ preventScroll: true });
}
