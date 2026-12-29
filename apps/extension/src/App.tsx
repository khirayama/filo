import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { refreshToken, SIGNED_IN_KEY, signIn, signOut, signUp } from "./auth";
import { api } from "./api";
import { webAppPath } from "./config";
import { trackEvent } from "./analytics";
import { Icon } from "./icons";
import { speech, type Voice } from "./speech";
import { announce } from "../../web/src/lib/announce";
import { isShortcutIgnoredFor, setShortcutsEnabled, shortcutsEnabled, subscribeShortcutsEnabled } from "../../web/src/lib/articleShortcuts";
import { LANGUAGE_NAMES, normalizeLanguage, SUPPORTED_LANGUAGES, translate, type SupportedLanguage } from "../../web/src/lib/messages";
import { applyTheme } from "../../web/src/lib/theme";
import {
  baseLanguage,
  sessionPageItem,
  articleUrlKey,
  EMPTY_READER_STATE,
  READER_SETTINGS_KEY,
  READER_STATE_KEY,
  READING_RATES,
  type ReaderCommand,
  type ReaderItem,
  type ReaderSettings,
  type ReaderState,
} from "./reader";

interface ActiveTab {
  id: number;
  url: string;
  title: string;
}

async function send(command: ReaderCommand): Promise<void> {
  const response = await chrome.runtime.sendMessage(command) as { ok?: boolean; error?: string } | undefined;
  if (!response?.ok) throw new Error(response?.error ?? "拡張機能を操作できませんでした。");
}

async function readActiveTab(): Promise<ActiveTab | null> {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (tab?.id === undefined || !tab.url || !/^https?:\/\//i.test(tab.url)) return null;
  return { id: tab.id, url: tab.url, title: tab.title ?? "" };
}

async function readHasSelection(tabId: number): Promise<boolean> {
  try {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => Boolean(window.getSelection()?.toString().trim()),
    });
    return result?.result === true;
  } catch {
    return false;
  }
}

function useStorageValue<T>(area: "local" | "session", key: string, fallback: T): T {
  const [value, setValue] = useState<T>(fallback);
  useEffect(() => {
    const storage = chrome.storage[area];
    void storage.get(key).then((stored) => setValue((stored[key] as T | undefined) ?? fallback));
    const onChanged = (changes: Record<string, chrome.storage.StorageChange>, changedArea: string) => {
      if (changedArea === area && key in changes) setValue((changes[key].newValue as T | undefined) ?? fallback);
    };
    chrome.storage.onChanged.addListener(onChanged);
    return () => chrome.storage.onChanged.removeListener(onChanged);
    // `fallback` is a constant default; re-subscribing on identity changes is not wanted.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [area, key]);
  return value;
}

const SHORTCUTS = [
  "Space  読み上げ開始／停止",
  "J  次の記事",
  "K  前の記事",
  "S  リーディングリストに追加",
  "V  元記事を開く",
  "Esc  ポップアップを閉じる",
  "?  ショートカット一覧を表示",
];

export function App() {
  const [language, setLanguage] = useState<SupportedLanguage>(() => normalizeLanguage(chrome.i18n.getUILanguage()));
  const t = useCallback((source: string, values?: Record<string, string | number>) => translate(source, language, values), [language]);

  // Account
  const [authChecked, setAuthChecked] = useState(false);
  const signedIn = useStorageValue<boolean>("local", SIGNED_IN_KEY, false);
  const isSignedIn = authChecked && signedIn === true;
  const [authOpen, setAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState<"sign-in" | "sign-up">("sign-in");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  // Reader
  const reader = useStorageValue<ReaderState>("session", READER_STATE_KEY, EMPTY_READER_STATE);
  const storedSettings = useStorageValue<Partial<ReaderSettings> | null>("local", READER_SETTINGS_KEY, null);
  const settings: ReaderSettings = {
    targetLanguage: storedSettings?.targetLanguage ?? language,
    rate: storedSettings?.rate ?? 1,
    voiceName: storedSettings?.voiceName ?? null,
  };
  const [voices, setVoices] = useState<Voice[]>([]);
  const [activeTab, setActiveTab] = useState<ActiveTab | null>(null);
  const [hasSelection, setHasSelection] = useState(false);

  // Reading list
  const [items, setItems] = useState<ReaderItem[]>([]);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const singleKeyShortcuts = useSyncExternalStore(subscribeShortcutsEnabled, shortcutsEnabled);
  const authButton = useRef<HTMLButtonElement>(null);
  const listHeading = useRef<HTMLHeadingElement>(null);

  const fail = useCallback((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)), []);

  useEffect(() => {
    void refreshToken().catch(() => null).finally(() => setAuthChecked(true));
    void speech.getVoices().then(setVoices);
    trackEvent("screen_view", { screen_name: "extension_popup" });
  }, []);

  useEffect(() => {
    document.documentElement.lang = language === "zh" ? "zh-CN" : language;
    document.title = t("Filo Reader");
  }, [language, t]);

  const loadActiveTab = useCallback(async () => {
    const tab = await readActiveTab();
    setActiveTab(tab);
    setHasSelection(tab ? await readHasSelection(tab.id) : false);
  }, []);

  useEffect(() => {
    void loadActiveTab();
    const refresh = () => void loadActiveTab();
    const onUpdated = (_tabId: number, changeInfo: { status?: string; url?: string; title?: string }) => {
      if (changeInfo.status === "complete" || changeInfo.url || changeInfo.title) refresh();
    };
    chrome.tabs.onActivated.addListener(refresh);
    chrome.tabs.onUpdated.addListener(onUpdated);
    return () => {
      chrome.tabs.onActivated.removeListener(refresh);
      chrome.tabs.onUpdated.removeListener(onUpdated);
    };
  }, [loadActiveTab]);

  const loadReadingList = useCallback(async () => {
    setListLoading(true);
    setListError(null);
    try {
      setItems(await api.listReadingList());
    } catch (cause) {
      setListError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setListLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isSignedIn) {
      setItems([]);
      setListError(null);
      return;
    }
    void loadReadingList();
    void api.getSettings().then((account) => {
      setLanguage(account.language);
      applyTheme(account.theme);
      // The account's display language is the default reading language until
      // the user picks one in the popup.
      void chrome.storage.local.get(READER_SETTINGS_KEY).then((stored) => {
        const persisted = stored[READER_SETTINGS_KEY] as Partial<ReaderSettings> | undefined;
        if (!persisted?.targetLanguage) {
          void send({ type: "setSettings", settings: { targetLanguage: account.language } }).catch(() => undefined);
        }
      });
    }, () => undefined);
  }, [isSignedIn, loadReadingList]);

  // Keep the list's read marks in step with the reading session.
  const sessionItems = reader.session?.items;
  useEffect(() => {
    if (!sessionItems) return;
    const read = new Set(sessionItems.filter((item) => item.isRead).map((item) => item.articleId));
    setItems((current) => current.map((item) => read.has(item.articleId) && !item.isRead ? { ...item, isRead: true } : item));
  }, [sessionItems]);

  const session = reader.session;
  const playback = reader.playback;
  const inReaderTab = session !== null && activeTab?.id === session.tabId;
  const currentArticle = inReaderTab ? sessionPageItem(session, activeTab?.url) : null;
  const currentArticleId = currentArticle?.articleId ?? null;
  const playingHere = playback !== null && playback.tabId === activeTab?.id;
  const playingElsewhere = playback !== null && !playingHere;

  const run = (command: ReaderCommand) => {
    setError(null);
    setNotice(null);
    void send(command).catch(fail);
  };

  const togglePlayback = () => {
    if (playback) {
      trackEvent("reading_stop");
      run({ type: "stop" });
    } else if (activeTab) {
      trackEvent("start_reading", { source: "extension_current_page" });
      const pageArticleKey = articleUrlKey(activeTab.url);
      const article = pageArticleKey ? items.find((item) => articleUrlKey(item.url) === pageArticleKey) : undefined;
      run({ type: "play", tabId: activeTab.id, kind: "page", article });
    }
  };

  const openOriginal = () => {
    const url = currentArticle?.url ?? activeTab?.url;
    if (url) void chrome.tabs.create({ url });
  };

  const readSelection = () => {
    if (!activeTab || !hasSelection) return;
    trackEvent("start_reading", { source: "extension_selection" });
    run({ type: "play", tabId: activeTab.id, kind: "selection" });
  };

  const addCurrentPage = async () => {
    if (!activeTab || adding) return;
    if (!isSignedIn) {
      setAuthError(null);
      setAuthOpen(true);
      return;
    }
    setAdding(true);
    setError(null);
    setNotice(null);
    try {
      const saved = await api.importArticle({ url: activeTab.url, title: activeTab.title });
      await send({ type: "savedPage", tabId: activeTab.id, pageUrl: activeTab.url, ...saved });
      trackEvent("add_to_reading_list", { source: "extension_current_page" });
      setNotice(t("リーディングリストに追加しました。"));
      await loadReadingList();
    } catch (cause) {
      fail(cause);
    } finally {
      setAdding(false);
    }
  };

  const removeItem = async (articleId: number) => {
    setError(null);
    try {
      await api.removeFromReadingList(articleId);
      trackEvent("remove_from_reading_list", { article_id: articleId });
      announce(t("リーディングリストから削除しました。"));
      // The row goes away with the focused button; its neighbor takes over.
      if (document.activeElement?.id === `remove-${articleId}`) {
        const index = items.findIndex((item) => item.articleId === articleId);
        const neighbor = items[index + 1] ?? items[index - 1];
        (neighbor ? document.getElementById(`remove-${neighbor.articleId}`) : listHeading.current)?.focus();
      }
      setItems((current) => current.filter((item) => item.articleId !== articleId));
    } catch (cause) {
      fail(cause);
    }
  };

  const selectItem = (articleId: number) => {
    trackEvent("select_item", { article_id: articleId });
    run({ type: "select", articleId });
  };

  const move = (delta: 1 | -1) => {
    if (session) run({ type: "move", delta });
  };

  const changeSettings = (patch: Partial<ReaderSettings>) => {
    const [setting] = Object.keys(patch);
    if (setting) trackEvent("settings_change", { setting, value: String(patch[setting as keyof ReaderSettings]) });
    run({ type: "setSettings", settings: patch });
  };

  const closeAuth = () => {
    setAuthOpen(false);
    authButton.current?.focus();
  };

  const submitAuth = async () => {
    if (authBusy) return;
    setAuthBusy(true);
    setAuthError(null);
    try {
      await (authMode === "sign-in" ? signIn : signUp)(authEmail, authPassword);
      setAuthPassword("");
      setAuthOpen(false);
    } catch (cause) {
      setAuthError(cause instanceof Error ? cause.message : "認証に失敗しました。");
    } finally {
      setAuthBusy(false);
    }
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isShortcutIgnoredFor(event.target as Element | null, event.key)) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key !== "escape" && !singleKeyShortcuts) return;
      if (event.key === "?") {
        event.preventDefault();
        setShowShortcuts((open) => !open);
      } else if (key === "escape") {
        event.preventDefault();
        if (showShortcuts) setShowShortcuts(false);
        else if (authOpen && !isSignedIn) closeAuth();
        else window.close();
      } else if (event.repeat) {
        return;
      } else if (key === " ") {
        event.preventDefault();
        togglePlayback();
      } else if (key === "j") {
        event.preventDefault();
        move(1);
      } else if (key === "k") {
        event.preventDefault();
        move(-1);
      } else if (key === "s") {
        event.preventDefault();
        void addCurrentPage();
      } else if (key === "v") {
        event.preventDefault();
        openOriginal();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const targetBase = baseLanguage(settings.targetLanguage);
  const languageVoices = voices.filter((voice) => baseLanguage(voice.lang) === targetBase);
  const pageTitle = currentArticle?.title || activeTab?.title || activeTab?.url;
  const playbackStatus = playback?.status === "preparing"
    ? t("準備しています…")
    : playback?.untranslated
      ? t("翻訳を利用できないため原文で読み上げています。")
      : null;
  const shownError = error ?? reader.error;
  const spokenStatus = notice ?? (playingHere ? playbackStatus : null);
  useEffect(() => {
    if (spokenStatus) announce(spokenStatus);
  }, [spokenStatus]);

  if (!authChecked) return <main className="empty-view" role="status">{t("サインイン状態を確認しています…")}</main>;

  return (
    <main className="popup">
      <header className="popup-header">
        <img className="brand-mark" src="/logo.svg" alt="" aria-hidden="true" width="22" height="22" />
        <span className="brand-name">Filo</span>
        <span className="header-spacer" />
        <button
          className="icon-button"
          aria-label={t("キーボードショートカット")}
          title={t("キーボードショートカット")}
          aria-expanded={showShortcuts}
          aria-controls="shortcuts"
          onClick={() => setShowShortcuts((open) => !open)}
        >
          <span aria-hidden="true">?</span>
        </button>
        {isSignedIn ? (
          <>
            <button className="text-button" onClick={() => void chrome.tabs.create({ url: webAppPath("/articles?readingList=1") })}>
              <Icon name="externalLink" size={14} />{t("Webを開く")}
            </button>
            <button className="text-button" onClick={() => void signOut()}>{t("サインアウト")}</button>
          </>
        ) : (
          <button ref={authButton} className="text-button" aria-expanded={authOpen} aria-controls="auth-panel" onClick={() => { setAuthError(null); setAuthOpen((open) => !open); }}>
            {authOpen ? t("閉じる") : t("サインイン")}
          </button>
        )}
      </header>

      {!isSignedIn && authOpen ? (
        <form
          id="auth-panel"
          className="auth-panel"
          aria-labelledby="auth-title"
          onSubmit={(event) => { event.preventDefault(); void submitAuth(); }}
          onKeyDown={(event) => {
            // Otherwise the browser closes the whole popup.
            if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            event.stopPropagation();
            closeAuth();
          }}
        >
          <h2 id="auth-title" className="section-label">{authMode === "sign-in" ? t("サインイン") : t("アカウント作成")}</h2>
          <input autoFocus aria-label={t("メールアドレス")} type="email" required autoComplete="email" value={authEmail} onChange={(event) => setAuthEmail(event.target.value)} placeholder={t("メールアドレス")} />
          <input aria-label={t("パスワード")} type="password" required minLength={8} autoComplete={authMode === "sign-in" ? "current-password" : "new-password"} value={authPassword} onChange={(event) => setAuthPassword(event.target.value)} placeholder={t("8文字以上のパスワード")} />
          <button className="button button-primary" aria-disabled={authBusy || undefined} type="submit">{authBusy ? t("処理中…") : authMode === "sign-in" ? t("サインイン") : t("登録")}</button>
          {authError ? <p role="alert" className="message message-error">{t(authError)}</p> : null}
          <button className="text-button auth-switch" type="button" onClick={() => { setAuthError(null); setAuthMode(authMode === "sign-in" ? "sign-up" : "sign-in"); }}>
            {authMode === "sign-in" ? t("アカウントを作成") : t("サインインへ戻る")}
          </button>
          {authMode === "sign-in" ? (
            <button className="text-button auth-switch" type="button" onClick={() => void chrome.tabs.create({ url: webAppPath("/forgot-password") })}>
              {t("パスワードをお忘れですか？")}
            </button>
          ) : null}
        </form>
      ) : null}

      {playingElsewhere ? (
        <div className="mini-player">
          <Icon name="play" size={14} filled />
          <span className="mini-player-title">{playback.title || t("読み上げ中")}</span>
          <button className="button button-small" onClick={() => run({ type: "stop" })}>
            <Icon name="pause" size={14} />{t("停止")}
          </button>
        </div>
      ) : null}

      <section className="reader-panel" aria-label={t("現在のページ")}>
        <p className="section-label">
          {inReaderTab ? `${t("リーディングリスト")} · ${session.index + 1} / ${session.items.length}` : t("現在のページ")}
        </p>
        <h1 className="page-title">{pageTitle || t("読み上げるページを開いてください")}</h1>
        <button className="button button-primary button-block" disabled={!activeTab && !playback} onClick={togglePlayback}>
          <Icon name={playback ? "pause" : "play"} size={16} />
          {playback ? t("読み上げを停止") : t("このページを読み上げ")}
        </button>
        <div className="button-row">
          <button className="button button-small" disabled={!activeTab || !hasSelection} onClick={readSelection}>
            <Icon name="play" size={14} />{t("選択範囲を読み上げ")}
          </button>
          <button className="button button-small" disabled={!activeTab} aria-disabled={adding || undefined} onClick={() => void addCurrentPage()}>
            <Icon name="queueAdd" size={14} />{t("リストに追加")}
          </button>
        </div>
        {playingHere && playbackStatus ? <p className="message">{playbackStatus}</p> : null}
        {notice ? <p className="message">{notice}</p> : null}
        {shownError ? <p role="alert" className="message message-error">{t(shownError)}</p> : null}

        <div className="settings-row">
          <label className="setting setting-voice">
            <span>{t("声")}</span>
            <select value={settings.voiceName ?? ""} onChange={(event) => changeSettings({ voiceName: event.target.value || null })}>
              <option value="">{t("自動")}</option>
              {languageVoices.map((voice) => <option value={voice.name} key={voice.name}>{voice.name}</option>)}
            </select>
          </label>
          <label className="setting">
            <span>{t("言語")}</span>
            <select value={targetBase ?? ""} onChange={(event) => changeSettings({ targetLanguage: event.target.value, voiceName: null })}>
              {SUPPORTED_LANGUAGES.map((code) => <option value={code} key={code}>{LANGUAGE_NAMES[code]}</option>)}
            </select>
          </label>
          <label className="setting setting-rate">
            <span>{t("速度")}</span>
            <select value={settings.rate} onChange={(event) => changeSettings({ rate: Number(event.target.value) })}>
              {READING_RATES.map((rate) => <option value={rate} key={rate}>{rate}x</option>)}
            </select>
          </label>
        </div>
      </section>

      {showShortcuts ? (
        <section id="shortcuts" className="shortcuts" aria-labelledby="shortcuts-title">
          <h2 id="shortcuts-title" className="section-label">{t("キーボードショートカット")}</h2>
          <ul>{SHORTCUTS.map((line) => <li key={line}>{t(line)}</li>)}</ul>
          <label className="shortcuts-toggle">
            <input type="checkbox" checked={singleKeyShortcuts} onChange={(event) => setShortcutsEnabled(event.target.checked)} />
            {t("文字キーのショートカットを使う")}
          </label>
        </section>
      ) : null}

      {isSignedIn ? (
        <section className="reading-list" aria-labelledby="reading-list-title">
          <h2 id="reading-list-title" ref={listHeading} tabIndex={-1} className="section-label list-heading">{t("リーディングリスト")}</h2>
          {listError ? <div role="alert"><p className="message message-error">{t(listError)}</p><button className="button button-small" onClick={() => void loadReadingList()}>{t("再試行")}</button></div> : null}
          {listLoading && items.length === 0 ? (
            <p className="message">{t("リーディングリストを読み込んでいます…")}</p>
          ) : items.length === 0 && !listError ? (
            <p className="message">{t("リーディングリストに記事がありません。")}</p>
          ) : items.length > 0 ? (
            <ul className="list">
              {items.map((item) => {
                const current = item.articleId === currentArticleId;
                return (
                  <li className={`list-row${current ? " list-row-current" : ""}`} key={item.articleId}>
                    <button className="list-row-main" aria-current={current || undefined} onClick={() => selectItem(item.articleId)}>
                      <span className="list-row-title">{item.title}</span>
                      <span className="list-row-meta">{t(item.isRead ? "既読" : "未読")}{item.feedTitle ? ` · ${item.feedTitle}` : ""}</span>
                    </button>
                    <button id={`remove-${item.articleId}`} className="icon-button icon-button-danger" aria-label={`${t("リーディングリストから削除")}: ${item.title}`} title={t("リーディングリストから削除")} onClick={() => void removeItem(item.articleId)}>
                      <Icon name="trash" size={16} />
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </section>
      ) : null}
    </main>
  );
}
