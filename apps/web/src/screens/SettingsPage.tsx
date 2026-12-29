import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useNavigate } from "react-router-dom";
import { useApi } from "../api/useApi";
import type { CreatedApiToken, DeletionAccepted, OpmlImportJob, Settings } from "../api/types";
import { authClient } from "../auth-client";
import { AccountDeletionDialog, EmailChangeDialog, PasswordChangeDialog } from "../components/AccountDialogs";
import { ApiTokens } from "../components/ApiTokens";
import { AppShell } from "../components/AppShell";
import { useAppData } from "../components/AppDataContext";
import { LicensesDialog, type LicenseKind } from "../components/LicensesDialog";
import { useTitleTranslation } from "../components/TitleTranslationContext";
import {
  Badge,
  Button,
  ErrorBox,
  FilterChip,
  Spinner,
  Switch,
  palette,
  useAnnouncement,
} from "../components/ui";
import { ShortcutHelpDialog } from "../components/ShortcutHelpDialog";
import { setShortcutsEnabled, shortcutsEnabled, subscribeShortcutsEnabled } from "../lib/articleShortcuts";
import { errorMessage, LANGUAGE_NAMES, SUPPORTED_LANGUAGES } from "../lib/messages";
import { trackEvent } from "../lib/analytics";

export function SettingsPage() {
  const api = useApi();
  const navigate = useNavigate();
  const { settings, loading, error: loadError, refresh, setSettings, language, t } = useAppData();
  const { supported: translationSupported, setShowSetup } = useTitleTranslation();
  const { data: session } = authClient.useSession();
  const [dialog, setDialog] = useState<"email" | "password" | "delete" | "shortcuts" | LicenseKind | null>(null);
  const closeDialog = useCallback(() => setDialog(null), []);
  const singleKeyShortcuts = useSyncExternalStore(subscribeShortcutsEnabled, shortcutsEnabled);
  const [error, setError] = useState<string | null>(null);
  const [importJob, setImportJob] = useState<OpmlImportJob | null>(null);
  const [createdToken, setCreatedToken] = useState<CreatedApiToken | null>(null);
  const [importing, setImporting] = useState(false);
  useAnnouncement(
    !importJob ? null
      : importJob.status === "completed"
        ? `${t("インポート完了")} ${t("追加 {created} / スキップ {skipped} / 失敗 {failed}", { created: importJob.created ?? 0, skipped: importJob.skipped ?? 0, failed: importJob.failed ?? 0 })}`
        : importJob.status === "failed" ? t("インポート失敗") : t("インポート処理中…"),
  );
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pollRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (pollRef.current) window.clearInterval(pollRef.current);
    };
  }, []);

  const update = async (patch: Parameters<typeof api.updateSettings>[0]) => {
    const previous = settings;
    if (previous) {
      // Update the local view first. Language changes must not wait for the
      // round trip to the API before the rest of the app is translated.
      setSettings({ ...previous, ...patch });
    }
    try {
      setSettings(await api.updateSettings(patch));
      for (const [setting, value] of Object.entries(patch)) {
        trackEvent("settings_change", {
          setting,
          value: Array.isArray(value) ? value.length : value,
        });
      }
    } catch (e) {
      if (previous) setSettings(previous);
      setError(errorMessage(e, language));
    }
  };

  const pollImport = (jobId: string) => {
    if (pollRef.current) window.clearInterval(pollRef.current);
    pollRef.current = window.setInterval(async () => {
      try {
        const job = await api.getOpmlImport(jobId);
        setImportJob(job);
        if (job.status === "completed" || job.status === "failed") {
          if (pollRef.current) window.clearInterval(pollRef.current);
          pollRef.current = null;
          if (job.status === "completed") void refresh();
        }
      } catch {
        // keep polling
      }
    }, 3000);
  };

  const importOpml = async (file: File) => {
    setImporting(true);
    setError(null);
    try {
      const job = await api.importOpml(file);
      trackEvent("import_opml", { file_type: file.name.toLowerCase().endsWith(".xml") ? "xml" : "opml" });
      setImportJob(job);
      pollImport(job.jobId);
    } catch (e) {
      setError(errorMessage(e, language));
    } finally {
      setImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const exportOpml = async () => {
    try {
      const blob = await api.exportOpml();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "filo-subscriptions.opml";
      a.click();
      // Revoking in the same task can cancel the download in some browsers.
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
      trackEvent("export_opml");
    } catch (e) {
      setError(errorMessage(e, language));
    }
  };

  const accountDeletionAccepted = (accepted: DeletionAccepted) => {
    try {
      sessionStorage.setItem("filo:deletionToken", accepted.deletionToken);
    } catch {
      // The status page falls back to the session while it lasts.
    }
    navigate("/settings/account-deletion");
  };

  return (
    <AppShell title={t("設定")}>
      <main className="fl-page fl-page--narrow">
        <div className="fl-stack" style={{ gap: "28px" }}>
          {error ?? loadError ? <ErrorBox message={(error ?? loadError)!} onRetry={() => void refresh()} /> : null}
          {loading || !settings ? (
            <Spinner />
          ) : (
            <>
              <SettingSection title={t("アカウント")}>
                <SettingRow label={t("メールアドレス")}>
                  <span className="fl-card-row-value">{session?.user.email}</span>
                </SettingRow>
                <div className="fl-card-row" style={{ justifyContent: "flex-start" }}>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
                    <Button onClick={() => setDialog("email")}>{t("メールアドレスを変更")}</Button>
                    <Button onClick={() => setDialog("password")}>{t("パスワードを変更")}</Button>
                  </div>
                </div>
              </SettingSection>

              <SettingSection title={t("表示")}>
                <SettingRow label={t("テーマ")} htmlFor="setting-theme">
                  <select
                    id="setting-theme"
                    className="fl-select"
                    value={settings.theme}
                    onChange={(e) => void update({ theme: e.target.value as Settings["theme"] })}
                    style={selectStyle}
                  >
                    <option value="system">{t("システムに合わせる")}</option>
                    <option value="light">{t("ライト")}</option>
                    <option value="dark">{t("ダーク")}</option>
                  </select>
                </SettingRow>
                <SettingRow label={t("言語")} hint={t("一覧の翻訳トグルは、タイトルをこの言語へ翻訳します。")} htmlFor="setting-language">
                  <select
                    id="setting-language"
                    aria-describedby="setting-language-hint"
                    className="fl-select"
                    value={settings.language}
                    onChange={(e) => void update({ language: e.target.value as Settings["language"] })}
                    style={selectStyle}
                  >
                    {SUPPORTED_LANGUAGES.map((code) => <option key={code} value={code} lang={code}>{LANGUAGE_NAMES[code]}</option>)}
                  </select>
                </SettingRow>
                <SettingRow label={t("記事の並び順")} htmlFor="setting-article-sort">
                  <select
                    id="setting-article-sort"
                    className="fl-select"
                    value={settings.articleSortOrder}
                    onChange={(e) => void update({ articleSortOrder: e.target.value as Settings["articleSortOrder"] })}
                    style={selectStyle}
                  >
                    <option value="published_at_desc">{t("公開日時が新しい順")}</option>
                    <option value="fetched_at_desc">{t("取得日時が新しい順")}</option>
                  </select>
                </SettingRow>
                <SettingRow label={t("開いた記事を既読にする")} htmlFor="setting-mark-read-on-open" inline>
                  <Switch
                    id="setting-mark-read-on-open"
                    checked={settings.markReadOnOpen}
                    onChange={(markReadOnOpen) => void update({ markReadOnOpen })}
                  />
                </SettingRow>
                <SettingRow label={t("キーボードショートカット")} hint={t("文字キーや数字キーだけで操作します。この端末だけの設定です。")} htmlFor="setting-shortcuts" inline>
                  <div style={{ alignItems: "center", display: "flex", flexShrink: 0, gap: "12px" }}>
                    <Button small onClick={() => setDialog("shortcuts")}>{t("一覧を表示")}</Button>
                    <Switch id="setting-shortcuts" checked={singleKeyShortcuts} onChange={setShortcutsEnabled} describedBy="setting-shortcuts-hint" />
                  </div>
                </SettingRow>
              </SettingSection>

              <SettingSection title={t("翻訳")}>
                {translationSupported ? (
                  <SettingRow label={t("翻訳の準備")} inline>
                    <Button small onClick={() => setShowSetup(true)}>{t("言語を確認")}</Button>
                  </SettingRow>
                ) : null}
                <SettingRow label={t("原文のまま読む言語")}>
                  <div role="group" aria-label={t("原文のまま読む言語")} style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
                    {SUPPORTED_LANGUAGES.map((code) => {
                      const checked = settings.readableLanguages.includes(code);
                      return (
                        <FilterChip
                          key={code}
                          label={LANGUAGE_NAMES[code]}
                          lang={code}
                          active={checked}
                          onClick={() => {
                            const next = checked
                              ? settings.readableLanguages.filter((l) => l !== code)
                              : [...settings.readableLanguages, code];
                            void update({ readableLanguages: next });
                          }}
                        />
                      );
                    })}
                  </div>
                </SettingRow>
              </SettingSection>

              <SettingSection title="OPML">
                <div className="fl-card-row" style={{ justifyContent: "flex-start" }}>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
                    <Button onClick={() => fileInputRef.current?.click()} disabled={importing}>
                      {importing ? t("アップロード中…") : t("インポート")}
                    </Button>
                    <Button onClick={() => void exportOpml()}>{t("エクスポート")}</Button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      aria-label={t("OPMLファイル")}
                      accept=".opml,.xml,text/xml,text/x-opml"
                      style={{ display: "none" }}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void importOpml(file);
                      }}
                    />
                  </div>
                </div>
                {importJob ? (
                  <div className="fl-card-row" style={{ alignItems: "flex-start", flexDirection: "column", gap: "8px", justifyContent: "center" }}>
                    {importJob.status === "pending" || importJob.status === "running" ? (
                      <Badge>{t("インポート処理中…")}</Badge>
                    ) : importJob.status === "completed" ? (
                      <>
                        <Badge tone="ok">{t("インポート完了")}</Badge>
                        <p style={{ color: palette.muted, fontSize: "13px", margin: 0 }}>
                          {t("追加 {created} / スキップ {skipped} / 失敗 {failed}", { created: importJob.created ?? 0, skipped: importJob.skipped ?? 0, failed: importJob.failed ?? 0 })}
                        </p>
                        {importJob.failures && importJob.failures.length > 0 ? (
                          <ul style={{ color: palette.muted, fontSize: "12px", margin: 0, paddingLeft: "18px" }}>
                            {importJob.failures.slice(0, 5).map((f, i) => (
                              <li key={i}>{f.feedUrl}</li>
                            ))}
                          </ul>
                        ) : null}
                      </>
                    ) : (
                      <Badge tone="danger">{t("インポート失敗")}</Badge>
                    )}
                  </div>
                ) : null}
              </SettingSection>

              <SettingSection title={t("APIトークン")}>
                <ApiTokens created={createdToken} onCreatedChange={setCreatedToken} />
              </SettingSection>

              <SettingSection title={t("法的情報")}>
                <div className="fl-card-row" style={{ justifyContent: "flex-start" }}>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
                    <Button onClick={() => setDialog("openSource")}>{t("オープンソースライセンス")}</Button>
                    <Button onClick={() => setDialog("bundledAssets")}>{t("同梱アセット")}</Button>
                  </div>
                </div>
              </SettingSection>

              <SettingSection title={t("アカウント操作")}>
                <div className="fl-card-row" style={{ justifyContent: "flex-start" }}>
                  <Button onClick={() => navigate("/sign-out")}>{t("サインアウト")}</Button>
                </div>
                <div className="fl-card-row fl-card-row--stack">
                  <p style={{ color: palette.muted, fontSize: "13px", lineHeight: 1.6, margin: 0 }}>
                    {t("アカウントを削除すると購読・タグ・記事の状態がすべて削除され、再ログインしても復元されません。")}
                  </p>
                  <Button kind="danger" onClick={() => setDialog("delete")}>
                    {t("アカウント削除")}
                  </Button>
                </div>
              </SettingSection>
            </>
          )}
        </div>
      </main>
      {dialog === "email" ? <EmailChangeDialog onClose={closeDialog} /> : null}
      {dialog === "password" ? <PasswordChangeDialog onClose={closeDialog} /> : null}
      {dialog === "openSource" || dialog === "bundledAssets" ? <LicensesDialog kind={dialog} onClose={closeDialog} /> : null}
      {dialog === "shortcuts" ? <ShortcutHelpDialog onClose={closeDialog} /> : null}
      {dialog === "delete" ? <AccountDeletionDialog onAccepted={accountDeletionAccepted} onClose={closeDialog} /> : null}
    </AppShell>
  );
}

const selectStyle = { minWidth: "200px" } as const;

function SettingSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="fl-section-title">{title}</h2>
      <div className="fl-card">{children}</div>
    </section>
  );
}

// `inline` keeps the control beside the label on every width (switches,
// small buttons); other rows stack under the label on narrow screens.
function SettingRow({ label, hint, htmlFor, inline, children }: { label: string; hint?: string; htmlFor?: string; inline?: boolean; children: React.ReactNode }) {
  return (
    <div className={`fl-card-row${inline ? "" : " fl-card-row--stack"}`}>
      <div className="fl-card-row-text">
        {htmlFor ? <label htmlFor={htmlFor} style={{ fontSize: "14px" }}>{label}</label> : <span style={{ fontSize: "14px" }}>{label}</span>}
        {hint ? <span id={htmlFor ? `${htmlFor}-hint` : undefined} className="fl-card-row-hint">{hint}</span> : null}
      </div>
      {children}
    </div>
  );
}
