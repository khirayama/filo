import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { ApiToken, CreatedApiToken } from "../api/types";
import { useApi } from "../api/useApi";
import { trackEvent } from "../lib/analytics";
import { errorMessage } from "../lib/messages";
import { useAppData } from "./AppDataContext";
import { useDialogs } from "./Dialogs";
import { Button, ErrorBox, Spinner, useAnnouncement, useKeepFocus } from "./ui";

const MAX_NAME_LENGTH = 50;
const TOKEN_NAME_ID = "api-token-name";

// The rows of the API token card in the settings: issue a token, copy it while
// it is shown, and delete the ones no longer used. The page holds the created
// token because the shell remounts its content when the layout width changes.
export function ApiTokens({ created, onCreatedChange }: { created: CreatedApiToken | null; onCreatedChange: (created: CreatedApiToken | null) => void }) {
  const api = useApi();
  const { language, t } = useAppData();
  const { confirm } = useDialogs();
  const [tokens, setTokens] = useState<ApiToken[] | null>(null);
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const keepFocus = useKeepFocus();
  useAnnouncement(created ? t("このトークンは今だけ表示されます。コピーして安全な場所に保管してください。") : null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setTokens(await api.getApiTokens());
    } catch (e) {
      setError(e);
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  const create = async (event: FormEvent) => {
    event.preventDefault();
    if (creating) return;
    setCreating(true);
    setError(null);
    try {
      const token = await api.createApiToken(name.trim());
      trackEvent("create_api_token");
      onCreatedChange(token);
      setTokens((current) => [token, ...(current ?? [])]);
      setName("");
    } catch (e) {
      setError(e);
    } finally {
      setCreating(false);
    }
  };

  const remove = async (token: ApiToken) => {
    const confirmed = await confirm({
      title: t("トークンを削除しますか？"),
      message: t("「{name}」を使っている連携は使えなくなります。", { name: token.name || t("名前なし") }),
      confirmLabel: t("削除する"),
      danger: true,
    });
    if (!confirmed) return;
    setError(null);
    try {
      await api.deleteApiToken(token.id);
      trackEvent("delete_api_token");
      keepFocus(TOKEN_NAME_ID);
      setTokens((current) => current?.filter(({ id }) => id !== token.id) ?? null);
      if (created?.id === token.id) onCreatedChange(null);
    } catch (e) {
      setError(e);
    }
  };

  return (
    <>
      <form className="fl-card-row fl-card-row--column" onSubmit={(event) => void create(event)}>
        <span className="fl-card-row-hint">
          {t("AIツールなどの外部プログラムから、MCPで購読・記事・リーディングリストを読み書きするためのトークンです。")}
        </span>
        <div style={{ display: "flex", gap: "8px" }}>
          <input
            id={TOKEN_NAME_ID}
            type="text"
            className="fl-input"
            aria-label={t("トークンの名前")}
            placeholder={t("例: Claude Code")}
            maxLength={MAX_NAME_LENGTH}
            value={name}
            onChange={(event) => setName(event.target.value)}
            style={{ flex: 1 }}
          />
          <Button type="submit" disabled={creating}>{creating ? t("発行中…") : t("トークンを発行")}</Button>
        </div>
      </form>
      {created ? <CreatedToken key={created.id} created={created} /> : null}
      {error ? (
        <div className="fl-card-row fl-card-row--column">
          <ErrorBox message={errorMessage(error, language)} onRetry={() => void load()} />
        </div>
      ) : null}
      {tokens === null ? (error ? null : <Spinner />) : tokens.length === 0 ? (
        <div className="fl-card-row"><span className="fl-card-row-hint">{t("発行済みのトークンはありません。")}</span></div>
      ) : tokens.map((token) => (
        <div key={token.id} className="fl-card-row">
          <div className="fl-card-row-text">
            <span style={{ fontSize: "14px", overflowWrap: "anywhere" }}>{token.name || t("名前なし")}</span>
            <span className="fl-card-row-hint">{t("{date}に発行", { date: new Date(token.createdAt).toLocaleDateString(language) })}</span>
          </div>
          <Button small ariaLabel={`${t("削除")}: ${token.name || t("名前なし")}`} onClick={() => void remove(token)}>{t("削除")}</Button>
        </div>
      ))}
    </>
  );
}

function CreatedToken({ created }: { created: CreatedApiToken }) {
  const { t } = useAppData();
  const [exampleName, setExampleName] = useState(created.setupExamples[0]?.name);
  const example = created.setupExamples.find(({ name }) => name === exampleName);

  return (
    <div className="fl-card-row fl-card-row--column" role="group" aria-label={t("トークン")}>
      <p style={{ fontSize: "13px", lineHeight: 1.6, margin: 0 }}>
        {t("このトークンは今だけ表示されます。コピーして安全な場所に保管してください。")}
      </p>
      <Copyable label={t("トークン")} value={created.token} />
      <Copyable label={t("MCPエンドポイント")} value={created.endpoint} />
      {example ? (
        <>
          <label className="fl-field">
            <span className="fl-field-label">{t("AIツールの設定例")}</span>
            <select className="fl-select" value={example.name} onChange={(event) => setExampleName(event.target.value)}>
              {created.setupExamples.map(({ name }) => <option key={name}>{name}</option>)}
            </select>
          </label>
          <Copyable key={example.name} label={example.location ?? t("ターミナルで実行")} value={example.snippet} />
        </>
      ) : null}
    </div>
  );
}

function Copyable({ label, value }: { label: string; value: string }) {
  const { t } = useAppData();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  useAnnouncement(copied ? t("コピーしました") : null);

  const copy = () => {
    void navigator.clipboard?.writeText(value).then(() => setCopied(true), () => undefined);
  };

  return (
    <div className="fl-field">
      <div style={{ alignItems: "center", display: "flex", gap: "8px", justifyContent: "space-between" }}>
        <span className="fl-field-label">{label}</span>
        <Button small ariaLabel={`${copied ? t("コピーしました") : t("コピー")}: ${label}`} onClick={copy}>{copied ? t("コピーしました") : t("コピー")}</Button>
      </div>
      <pre className="fl-code">{value}</pre>
    </div>
  );
}
