import { useCallback, useEffect, useRef, useState, type ReactNode, type UIEvent } from "react";
import { Link, useLocation, useNavigate, useNavigationType, useSearchParams } from "react-router-dom";
import type { Subscription } from "../api/types";
import { announce } from "../lib/announce";
import { appShortcut, isShortcutIgnoredFor, shortcutsEnabled } from "../lib/articleShortcuts";
import { focusPageTitle, focusableElements, isFocusLost, PAGE_TITLE_ID, trapTab } from "../lib/focus";
import { groupSubscriptionsByTag } from "../lib/grouping";
import { usePageTitle } from "../lib/pageTitle";
import { useAppData } from "./AppDataContext";
import { Brand } from "./Brand";
import { ShortcutHelpDialog } from "./ShortcutHelpDialog";
import { Icon, IconButton, MenuItem, usePopover, type IconName } from "./ui";

const DESKTOP_QUERY = "(min-width: 1024px)";

export function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState(() => window.matchMedia(DESKTOP_QUERY).matches);
  useEffect(() => {
    const mq = window.matchMedia(DESKTOP_QUERY);
    const onChange = () => setIsDesktop(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return isDesktop;
}

function isDrawerHistoryEntry(location: ReturnType<typeof useLocation>): boolean {
  return (location.state as { drawer?: boolean } | null)?.drawer === true;
}

const DRAWER_ANIMATION_MS = 200;

// Every screen mounts its own shell, so what the sidebar remembers lives
// outside it: opening a feed must not collapse its group or scroll back up.
const SIDEBAR_EXPANDED_KEY = "filo:sidebar-expanded";
let sidebarScrollTop = 0;
const rememberSidebarScroll = (event: UIEvent<HTMLElement>) => { sidebarScrollTop = event.currentTarget.scrollTop; };
const restoreSidebarScroll = (element: HTMLElement | null) => { if (element) element.scrollTop = sidebarScrollTop; };

type SidebarGroupKey = number | "untagged";

function loadExpandedGroups(): Set<SidebarGroupKey> {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(SIDEBAR_EXPANDED_KEY) ?? "[]");
    return new Set(Array.isArray(stored) ? stored.filter((key): key is SidebarGroupKey => typeof key === "number" || key === "untagged") : []);
  } catch {
    return new Set();
  }
}

function storeExpandedGroups(groups: Set<SidebarGroupKey>): void {
  try {
    localStorage.setItem(SIDEBAR_EXPANDED_KEY, JSON.stringify([...groups]));
  } catch {
    // Still expanded for this visit.
  }
}

// Every signed-in screen shares one header: an optional back button (task
// screens), the title, and trailing actions. On mobile the header is the app
// bar itself, led by the menu button unless the screen has a back button.
export function AppShell({
  title,
  onBack,
  actions,
  children,
}: {
  title: string;
  onBack?: () => void;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const { t } = useAppData();
  const isDesktop = useIsDesktop();
  const location = useLocation();
  const navigate = useNavigate();

  // Each screen mounts its own shell, so a mount is a screen change: slide in
  // from the right going forward and from the left going back, like the
  // native stacks. The articles screen is the root, so reaching it is "back".
  // Views of the same screen (tag, reading list, drawer) do not remount.
  const navigationType = useNavigationType();
  const [enter] = useState(() =>
    location.key === "default" || navigationType === "REPLACE"
      ? undefined
      : navigationType === "POP" || location.pathname === "/articles" ? "pop" : "push",
  );

  usePageTitle(title);
  // The new screen starts at its title unless a field took the focus. A view
  // that changes in place keeps the focus and says what it became.
  const announcedTitle = useRef(title);
  useEffect(() => {
    if (location.key !== "default" && isFocusLost()) focusPageTitle();
  }, []);
  useEffect(() => {
    if (announcedTitle.current !== title) announce(title);
    announcedTitle.current = title;
  }, [title]);

  const [helpOpen, setHelpOpen] = useState(false);
  const closeHelp = useCallback(() => setHelpOpen(false), []);

  // The mobile drawer lives on the history stack: opening pushes an entry with
  // `state.drawer`, so the browser/OS back gesture closes it, and closing via
  // the scrim or ✕ just navigates back. Whether it is open derives entirely
  // from the current history entry.
  const drawerRequested = !isDesktop && (location.state as { drawer?: boolean } | null)?.drawer === true;
  const wasDesktop = useRef(isDesktop);
  const previousFocus = useRef<HTMLElement | null>(null);
  const openDrawer = () => {
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    navigate(location.pathname + location.search, { state: { drawer: true } });
  };
  const closeDrawer = () => {
    if (location.key === "default") navigate(location.pathname + location.search, { replace: true });
    else navigate(-1);
  };

  useEffect(() => {
    if (!wasDesktop.current && isDesktop && isDrawerHistoryEntry(location)) {
      navigate(location.pathname + location.search, { replace: true });
    }
    wasDesktop.current = isDesktop;
  }, [isDesktop, location, navigate]);

  // Keep the drawer mounted while it slides out; `shown` drives the CSS
  // transition (false on mount → slide in on the next frame).
  const [drawerMounted, setDrawerMounted] = useState(drawerRequested);
  const [drawerShown, setDrawerShown] = useState(drawerRequested);
  useEffect(() => {
    if (drawerRequested) {
      setDrawerMounted(true);
      const raf = requestAnimationFrame(() => setDrawerShown(true));
      return () => cancelAnimationFrame(raf);
    }
    setDrawerShown(false);
    const timer = window.setTimeout(() => setDrawerMounted(false), DRAWER_ANIMATION_MS);
    return () => window.clearTimeout(timer);
  }, [drawerRequested]);

  useEffect(() => {
    if (!drawerMounted || !drawerShown) {
      if (!drawerMounted) {
        previousFocus.current?.focus();
        previousFocus.current = null;
      }
      return;
    }
    const drawer = document.getElementById("filo-mobile-drawer");
    focusableElements(drawer)[0]?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeDrawer();
      } else {
        trapTab(event, drawer);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [drawerMounted, drawerShown]);

  // The keys of every signed-in screen (SPEC/SHORTCUTS.md).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || document.querySelector("[role='dialog'][aria-modal='true']")) return;
      if (isShortcutIgnoredFor(event.target as Element | null, event.key)) return;
      const shortcut = appShortcut(event);
      if (!shortcut) return;
      if (shortcut.action === "back") {
        if (!onBack) return;
        event.preventDefault();
        onBack();
        return;
      }
      if (!shortcutsEnabled()) return;
      event.preventDefault();
      if (shortcut.action === "help") setHelpOpen(true);
      else navigate(articleViewHref(shortcut.to, location.pathname, new URLSearchParams(location.search)));
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [location, navigate, onBack]);

  const lead = onBack ? (
    <IconButton icon="back" label={t("戻る")} onClick={onBack} />
  ) : !isDesktop ? (
    <IconButton
      icon="menu"
      label={t("メニュー")}
      ariaExpanded={drawerRequested}
      ariaHaspopup="dialog"
      ariaControls="filo-mobile-drawer"
      onClick={openDrawer}
    />
  ) : null;

  const header = (
    <header data-filo-page-header="true" className={`fl-page-header${lead ? " fl-page-header--with-lead" : ""}`}>
      {lead}
      <div className="fl-page-header-title" style={lead ? { marginLeft: "4px" } : undefined}>
        <h1 id={PAGE_TITLE_ID} tabIndex={-1}>{title}</h1>
      </div>
      {actions ? <div className="fl-page-header-actions">{actions}</div> : null}
    </header>
  );

  if (isDesktop) {
    return (
      <div style={{ minHeight: "100vh" }}>
        <button type="button" className="fl-btn fl-btn--primary fl-skip-link" onClick={focusPageTitle}>{t("本文へ移動")}</button>
        <aside
          aria-label={t("サイドバー")}
          className="fl-sidebar"
          style={{
            bottom: 0,
            left: 0,
            position: "fixed",
            top: 0,
            width: "var(--sidebar-width)",
            zIndex: 20,
          }}
        >
          <SidebarNav />
        </aside>
        <div
          data-filo-scroll-container="true"
          data-filo-enter={enter}
          style={{
            height: "100vh",
            marginLeft: "var(--sidebar-width)",
            minWidth: 0,
            overflowY: "auto",
          }}
        >
          {header}
          {children}
        </div>
        {helpOpen ? <ShortcutHelpDialog onClose={closeHelp} /> : null}
      </div>
    );
  }

  return (
    <div data-filo-enter={enter} style={{ minHeight: "100vh" }}>
      {header}
      {drawerMounted ? (
        <div
          id="filo-mobile-drawer"
          role="dialog"
          aria-modal="true"
          aria-label={t("メニュー")}
          style={{ inset: 0, position: "fixed", zIndex: 30 }}
        >
          <aside
            aria-label={t("サイドバー")}
            data-filo-drawer-panel="true"
            className="fl-sidebar"
            style={{
              inset: 0,
              position: "absolute",
              transform: drawerShown ? "translateX(0)" : "translateX(-100%)",
              transition: `transform ${DRAWER_ANIMATION_MS}ms var(--fl-ease-drawer)`,
            }}
          >
            <SidebarNav trailing={<IconButton icon="close" size={16} label={t("閉じる")} onClick={closeDrawer} />} />
          </aside>
        </div>
      ) : null}
      <div>{children}</div>
      {helpOpen ? <ShortcutHelpDialog onClose={closeHelp} /> : null}
    </div>
  );
}

function AddMenu() {
  const navigate = useNavigate();
  const { t } = useAppData();
  const { open, setOpen, ref } = usePopover();
  const go = (to: string) => {
    setOpen(false);
    navigate(to);
  };
  return (
    <div ref={ref} style={{ display: "flex", position: "relative" }}>
      <IconButton
        icon="plus"
        size={16}
        label={t("追加")}
        ariaExpanded={open}
        ariaHaspopup="menu"
        ariaControls="filo-add-menu"
        onClick={() => setOpen((value) => !value)}
      />
      {open ? (
        <div id="filo-add-menu" role="menu" aria-label={t("追加")} className="fl-menu" style={{ minWidth: "200px" }}>
          <MenuItem role="menuitem" icon="rss" label={t("フィードを追加")} onClick={() => go("/feeds/new")} />
          <MenuItem role="menuitem" icon="playlist" label={t("記事を追加")} onClick={() => go("/articles/new")} />
        </div>
      ) : null}
    </div>
  );
}

function SidebarNav({ trailing }: { trailing?: ReactNode }) {
  const { tags, subscriptions, unreadCounts, t } = useAppData();
  const [expandedTags, setExpandedTags] = useState(loadExpandedGroups);

  const toggleExpand = (key: SidebarGroupKey) => {
    const next = new Set(expandedTags);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setExpandedTags(next);
    storeExpandedGroups(next);
  };

  const groups = groupSubscriptionsByTag(tags, subscriptions);

  return (
    <>
      <div className="fl-sidebar-header">
        <Link to="/articles" className="fl-nav-row fl-nav-brand">
          <span className="fl-nav-icon"><Brand showName={false} /></span>
          <span className="fl-nav-label">Filo</span>
        </Link>
        <AddMenu />
        {trailing}
      </div>
      <nav ref={restoreSidebarScroll} onScroll={rememberSidebarScroll} aria-label={t("メインナビゲーション")} className="fl-nav">
        <div>
          <SidebarLink to="/articles" icon="inbox" label={t("全ての記事")} count={unreadCounts.allArticles} />
          <SidebarLink to="/articles?readingList=1" icon="playlist" label={t("リーディングリスト")} count={unreadCounts.readingList} />
          <SidebarLink to="/articles?bookmarked=1" icon="bookmark" label={t("ブックマーク")} />
        </div>

        <div role="group" aria-labelledby="filo-sidebar-feeds">
          <h2 id="filo-sidebar-feeds" className="fl-nav-section">{t("フィード")}</h2>
          {groups.map((group) => {
            if (group.items.length === 0 && group.key === "untagged") return null;
            const unreadCount = group.items.reduce((total, subscription) => total + subscription.unreadCount, 0);
            const label = group.key === "untagged" ? t("タグなし") : group.label;
            const expanded = expandedTags.has(group.key);
            const groupId = `filo-sidebar-group-${String(group.key)}`;
            return (
              <div key={String(group.key)}>
                <div className="fl-nav-group">
                  {group.tag !== undefined ? (
                    <>
                      <button
                        type="button"
                        className="fl-nav-disclosure"
                        aria-label={`${label}: ${expanded ? t("折りたたむ") : t("展開")}`}
                        title={`${label}: ${expanded ? t("折りたたむ") : t("展開")}`}
                        aria-expanded={expanded}
                        aria-controls={groupId}
                        onClick={() => toggleExpand(group.key)}
                      >
                        <Icon name="chevronRight" size={16} />
                      </button>
                      <SidebarRowLink to={`/articles?tagId=${group.tag.id}`} label={label} count={unreadCount} />
                    </>
                  ) : (
                    // It has no list of its own: the whole row expands.
                    <button type="button" className="fl-nav-row" style={{ color: "var(--fl-muted)" }} aria-expanded={expanded} aria-controls={groupId} onClick={() => toggleExpand(group.key)}>
                      <span className="fl-nav-disclosure"><Icon name="chevronRight" size={16} /></span>
                      <span className="fl-nav-label">{label}</span>
                      <NavCount count={unreadCount} />
                    </button>
                  )}
                </div>
                <div id={groupId} className="fl-nav-children" data-expanded={expanded}>
                  <div>
                    {group.items.map((subscription) => (
                      <SubscriptionLink key={subscription.id} subscription={subscription} />
                    ))}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <div className="fl-nav-footer">
          <SidebarLink to="/subscriptions" icon="rss" label={t("購読管理")} />
          <SidebarLink to="/tags" icon="tag" label={t("タグ管理")} />
          <SidebarLink to="/status" icon="activity" label={t("処理ステータス")} />
          <SidebarLink to="/settings" icon="gear" label={t("設定")} />
        </div>
      </nav>
    </>
  );
}

function useIsActive(to: string): boolean {
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const [path, query] = to.split("?");
  if (location.pathname !== path) return false;
  const target = new URLSearchParams(query ?? "");
  const keys = ["readingList", "bookmarked", "tagId"];
  return keys.every((key) => (target.get(key) ?? null) === (searchParams.get(key) ?? null));
}

// Switching between article views keeps the read filter and order, as the
// iOS and Android apps do.
function useArticleViewHref(to: string): string {
  const location = useLocation();
  const [searchParams] = useSearchParams();
  return articleViewHref(to, location.pathname, searchParams);
}

function articleViewHref(to: string, pathname: string, searchParams: URLSearchParams): string {
  const [path, query] = to.split("?");
  if (path !== "/articles" || pathname !== "/articles") return to;
  const next = new URLSearchParams(query ?? "");
  for (const key of ["read", "sort", "readOrder"]) {
    const value = searchParams.get(key);
    if (value !== null) next.set(key, value);
  }
  const search = next.toString();
  return search ? `${path}?${search}` : path;
}

// The bare number is for the eye; a screen reader hears what it counts.
function NavCount({ count = 0 }: { count?: number }) {
  const { t } = useAppData();
  if (count <= 0) return null;
  return (
    <span className="fl-nav-count">
      <span aria-hidden="true">{count}</span>
      <span className="fl-sr-only">{t("未読{count}件", { count })}</span>
    </span>
  );
}

function SidebarLink({ to, icon, label, count }: { to: string; icon: IconName; label: string; count?: number }) {
  const active = useIsActive(to);
  const href = useArticleViewHref(to);
  return (
    <Link to={href} aria-current={active ? "page" : undefined} className="fl-nav-row">
      <span className="fl-nav-icon"><Icon name={icon} size={16} /></span>
      <span className="fl-nav-label">{label}</span>
      <NavCount count={count} />
    </Link>
  );
}

function SidebarRowLink({ to, label, count }: { to: string; label: string; count?: number }) {
  const active = useIsActive(to);
  const href = useArticleViewHref(to);
  return (
    <Link to={href} aria-current={active ? "page" : undefined} className="fl-nav-row">
      <span className="fl-nav-label">{label}</span>
      <NavCount count={count} />
    </Link>
  );
}

function SubscriptionLink({ subscription }: { subscription: Subscription }) {
  const location = useLocation();
  const { t } = useAppData();
  const active = location.pathname === `/subscriptions/${subscription.id}`;
  const title = subscription.customTitle ?? subscription.feed.title;
  const unhealthy =
    subscription.initialFetchStatus === "failed" || subscription.feedHealthStatus === "paused";
  const stale = subscription.feedHealthStatus === "stale";
  return (
    <Link
      to={`/subscriptions/${subscription.id}`}
      aria-current={active ? "page" : undefined}
      title={unhealthy ? `${title}（${t("更新異常")}）` : stale ? `${title}（${t("しばらく更新なし")}）` : title}
      className="fl-nav-row"
      data-stale={stale}
    >
      <span className="fl-nav-label">{title}</span>
      {unhealthy ? <span className="fl-nav-alert" role="img" aria-label={t("更新異常")} /> : null}
      <NavCount count={subscription.unreadCount} />
    </Link>
  );
}
