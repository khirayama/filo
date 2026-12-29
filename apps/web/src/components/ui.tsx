import { useCallback, useEffect, useRef, useState, type AriaAttributes, type MouseEvent as ReactMouseEvent, type ReactNode, type RefObject } from "react";
import { announce } from "../lib/announce";
import { focusPageTitle, focusableElements, isFocusLost, trapTab } from "../lib/focus";
import { Icon, type IconName } from "./icons";
import { useAppData } from "./AppDataContext";

export { Icon, type IconName } from "./icons";

export function useDialogFocus(open: boolean, containerId: string, onClose: () => void) {
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const container = document.getElementById(containerId);
    focusableElements(container)[0]?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        close.current();
      } else {
        trapTab(event, container);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      previousFocus?.focus();
      if (isFocusLost()) focusPageTitle();
    };
  }, [containerId, open]);
}

// A popover (`.fl-menu`) under the button that opens it. It takes the focus
// while open and gives it back to the button. It closes on Escape and when the
// focus or a pointer press goes elsewhere; the arrow keys walk a `role="menu"`.
export function usePopover(): { open: boolean; setOpen: (open: boolean | ((current: boolean) => boolean)) => void; ref: RefObject<HTMLDivElement | null> } {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const anchor = ref.current;
    const popup = anchor?.querySelector(".fl-menu");
    const trigger = anchor?.querySelector<HTMLElement>("[aria-haspopup]");
    const isMenu = popup?.getAttribute("role") === "menu";
    focusableElements(popup)[0]?.focus({ preventScroll: true });

    // Listens ahead of the page, so that Escape closes only the popover and
    // not the drawer around it.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        return;
      }
      if (!isMenu || !popup?.contains(document.activeElement)) return;
      if (event.key === "Tab") {
        // From the button, Tab goes on to its neighbour.
        trigger?.focus();
        setOpen(false);
        return;
      }
      const items = focusableElements(popup);
      const index = items.indexOf(document.activeElement as HTMLElement);
      const target = event.key === "ArrowDown" ? items[(index + 1) % items.length]
        : event.key === "ArrowUp" ? items[(index - 1 + items.length) % items.length]
          : event.key === "Home" ? items[0]
            : event.key === "End" ? items[items.length - 1]
              : undefined;
      if (!target) return;
      event.preventDefault();
      target.focus();
    };
    const closeOutside = (event: Event) => {
      if (anchor && !anchor.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("focusin", closeOutside);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("focusin", closeOutside);
      if (isFocusLost()) trigger?.focus({ preventScroll: true });
    };
  }, [open]);

  return { open, setOpen, ref };
}

// Holds on to the focus when the focused control moves in a list or goes away
// with its row. The caller names, by id, the controls to try in its place.
export function useKeepFocus(): (...ids: string[]) => void {
  const wanted = useRef<{ from: Element | null; ids: string[] } | null>(null);
  useEffect(() => {
    if (!wanted.current || document.activeElement === wanted.current.from) return;
    if (isFocusLost()) {
      const target = wanted.current.ids.map((id) => document.getElementById(id)).find((element) => element !== null);
      if (target) target.focus();
      else focusPageTitle();
    }
    wanted.current = null;
  });
  return useCallback((...ids: string[]) => { wanted.current = { from: document.activeElement, ids }; }, []);
}

// All colors resolve to CSS variables declared in global.css so that the
// light/dark theme (settings.theme) applies to every inline style.
export const palette = {
  bg: "var(--fl-bg)",
  surface: "var(--fl-surface)",
  text: "var(--fl-text)",
  border: "var(--fl-border)",
  mutedBorder: "var(--fl-muted-border)",
  muted: "var(--fl-muted)",
  danger: "var(--fl-danger)",
  dangerBg: "var(--fl-danger-bg)",
  accent: "var(--fl-accent)",
  control: "var(--fl-control)",
  star: "var(--fl-star)",
  ok: "var(--fl-ok)",
  warn: "var(--fl-warn)",
};

type ButtonKind = "primary" | "secondary" | "ghost" | "danger";

// A disabled button stays focusable, so a button that waits for its own action
// (or has just moved a row to the end) does not drop the keyboard focus. The
// press is swallowed, which also stops the form a submit button belongs to.
export function Button({
  children,
  onClick,
  disabled,
  kind = "secondary",
  type = "button",
  small,
  icon,
  title,
  ariaBusy,
  ariaDescribedBy,
  ariaExpanded,
  ariaHaspopup,
  ariaControls,
  ariaLabel,
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  kind?: ButtonKind;
  type?: "button" | "submit";
  small?: boolean;
  icon?: IconName;
  title?: string;
  ariaBusy?: boolean;
  ariaDescribedBy?: string;
  ariaExpanded?: boolean;
  ariaHaspopup?: AriaAttributes["aria-haspopup"];
  ariaControls?: string;
  ariaLabel?: string;
}) {
  return (
    <button
      type={type}
      onClick={(event) => {
        if (disabled) event.preventDefault();
        else onClick?.();
      }}
      aria-disabled={disabled || undefined}
      aria-expanded={ariaExpanded}
      aria-haspopup={ariaHaspopup}
      aria-controls={ariaControls}
      aria-label={ariaLabel}
      title={title}
      aria-busy={ariaBusy}
      aria-describedby={ariaDescribedBy}
      className={`fl-btn fl-btn--${kind}${small ? " fl-btn--sm" : ""}`}
    >
      {icon ? <Icon name={icon} size={small ? 14 : 16} /> : null}
      {children}
    </button>
  );
}

export function FilterChip({ label, lang, active, onClick }: { label: string; lang?: string; active: boolean; onClick: () => void }) {
  return (
    <button type="button" lang={lang} onClick={onClick} aria-pressed={active} className="fl-chip">
      {label}
    </button>
  );
}

export function MenuItem({ label, onClick, danger, icon, role }: { label: string; onClick: () => void; danger?: boolean; icon?: IconName; role?: "menuitem" }) {
  return (
    <button type="button" onClick={onClick} role={role} className={`fl-menu-item${danger ? " fl-menu-item--danger" : ""}`}>
      {icon ? <Icon name={icon} size={16} /> : null}
      {label}
    </button>
  );
}

export function Switch({ id, checked, onChange, label, describedBy }: { id?: string; checked: boolean; onChange: (checked: boolean) => void; label?: string; describedBy?: string }) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-describedby={describedBy}
      className="fl-switch"
      onClick={() => onChange(!checked)}
    />
  );
}

export function Spinner({ label = "読み込み中…" }: { label?: string }) {
  const { t } = useAppData();
  return (
    <p
      role="status"
      aria-live="polite"
      style={{ alignItems: "center", color: palette.muted, display: "flex", fontSize: "13px", gap: "8px", justifyContent: "center", margin: 0, padding: "32px 16px" }}
    >
      <span className="fl-spinner" aria-hidden="true" />
      {label === "読み込み中…" ? t(label) : label}
    </p>
  );
}

export function Toast({ message }: { message: string }) {
  useAnnouncement(message);
  return <p className="fl-toast">{message}</p>;
}

// Speaks a status shown on screen, now and each time it changes.
export function useAnnouncement(message: string | null) {
  useEffect(() => {
    if (message) announce(message);
  }, [message]);
}

export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const { t } = useAppData();
  return (
    <div
      role="alert"
      aria-live="assertive"
      style={{
        alignItems: "center",
        background: palette.dangerBg,
        borderRadius: "var(--fl-radius)",
        color: palette.danger,
        display: "flex",
        fontSize: "14px",
        gap: "12px",
        justifyContent: "space-between",
        lineHeight: 1.5,
        padding: "10px 12px 10px 16px",
      }}
    >
      <span>{message}</span>
      {onRetry ? (
        <Button small onClick={onRetry}>
          {t("再試行")}
        </Button>
      ) : null}
    </div>
  );
}

export function EmptyState({ icon, children }: { icon?: IconName; children: ReactNode }) {
  return (
    <div className="fl-empty">
      {icon ? (
        <span
          aria-hidden="true"
          style={{ alignItems: "center", background: "var(--fl-hover)", borderRadius: "50%", display: "inline-flex", height: "48px", justifyContent: "center", width: "48px" }}
        >
          <Icon name={icon} size={22} />
        </span>
      ) : null}
      {children}
    </div>
  );
}

const BADGE_TONES = {
  muted: { background: "var(--fl-pressed)", color: palette.muted },
  warn: { background: "var(--fl-warn-bg)", color: palette.warn },
  danger: { background: palette.dangerBg, color: palette.danger },
  ok: { background: "var(--fl-ok-bg)", color: palette.ok },
} as const;

export function Badge({ children, tone = "muted" }: { children: ReactNode; tone?: keyof typeof BADGE_TONES }) {
  return (
    <span className="fl-badge" style={BADGE_TONES[tone]}>
      {children}
    </span>
  );
}

// Inline status text with a leading dot: quieter than a badge, for states that
// sit inside a row's metadata line.
export function StatusText({ children, tone = "muted" }: { children: ReactNode; tone?: keyof typeof BADGE_TONES }) {
  return (
    <span className="fl-status" style={{ color: BADGE_TONES[tone].color }}>
      {children}
    </span>
  );
}

export function IconButton({
  id,
  icon,
  label,
  context,
  onClick,
  active,
  disabled,
  size = 18,
  filled,
  color,
  danger,
  spinning,
  indicator,
  ariaExpanded,
  ariaHaspopup,
  ariaControls,
}: {
  id?: string;
  icon: IconName;
  label: string;
  // What the action applies to, where the same button repeats down a list.
  context?: string;
  onClick?: (e: ReactMouseEvent) => void;
  active?: boolean;
  disabled?: boolean;
  size?: number;
  filled?: boolean;
  color?: string;
  danger?: boolean;
  // The icon turns while the action it started is still running.
  spinning?: boolean;
  // A dot on the icon: something behind this button is not at its default.
  indicator?: boolean;
  ariaExpanded?: boolean;
  ariaHaspopup?: AriaAttributes["aria-haspopup"];
  ariaControls?: string;
}) {
  const box = `${size + 14}px`;
  return (
    <button
      id={id}
      type="button"
      title={label}
      aria-label={context ? `${label}: ${context}` : label}
      aria-expanded={ariaExpanded}
      aria-haspopup={ariaHaspopup}
      aria-controls={ariaControls}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!disabled) onClick?.(e);
      }}
      aria-disabled={disabled || undefined}
      aria-busy={spinning || undefined}
      className={`fl-icon-btn${danger ? " fl-icon-btn--danger" : ""}${spinning ? " fl-icon-btn--spinning" : ""}`}
      style={{ color: color ?? (active ? palette.text : undefined), height: box, width: box }}
    >
      <Icon name={icon} size={size} filled={filled ?? active} />
      {indicator ? <span aria-hidden="true" className="fl-icon-btn-dot" /> : null}
    </button>
  );
}

function relativeTime(iso: string | null, labels: { now: string; m: string; h: string; d: string }, dateFormat: Intl.DateTimeFormatOptions, language: string): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const minutes = Math.floor((Date.now() - date.getTime()) / 60_000);
  if (minutes < 1) return labels.now;
  if (minutes < 60) return `${minutes}${labels.m}`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}${labels.h}`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}${labels.d}`;
  const locale = language === "zh" ? "zh-CN" : language === "ko" ? "ko-KR" : language === "es" ? "es-ES" : language === "en" ? "en-US" : "ja-JP";
  return date.toLocaleDateString(locale, dateFormat);
}

export function formatTime(iso: string | null, language = "ja"): string {
  const labels = language === "en"
    ? { now: "just now", m: " min ago", h: " hr ago", d: " days ago" }
    : language === "zh"
      ? { now: "刚刚", m: "分钟前", h: "小时前", d: "天前" }
      : language === "ko"
        ? { now: "방금", m: "분 전", h: "시간 전", d: "일 전" }
        : language === "es"
          ? { now: "ahora", m: " min", h: " h", d: " días" }
          : { now: "たった今", m: "分前", h: "時間前", d: "日前" };
  return relativeTime(iso, labels, { year: "numeric", month: "short", day: "numeric" }, language);
}

export function formatTimeCompact(iso: string | null, language = "ja"): string {
  const labels = language === "ja"
    ? { now: "今", m: "分", h: "時間", d: "日" }
    : language === "zh"
      ? { now: "刚刚", m: "分", h: "时", d: "天" }
      : language === "ko"
        ? { now: "방금", m: "분", h: "시간", d: "일" }
        : language === "es"
          ? { now: "ahora", m: "m", h: "h", d: "d" }
          : { now: "now", m: "m", h: "h", d: "d" };
  return relativeTime(iso, labels, { month: "numeric", day: "numeric" }, language);
}
