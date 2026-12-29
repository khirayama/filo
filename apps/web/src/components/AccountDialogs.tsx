import { useCallback, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { DeletionAccepted } from "../api/types";
import { useApi } from "../api/useApi";
import { errorMessage } from "../lib/messages";
import { useAppData } from "./AppDataContext";
import { Button, ErrorBox, useDialogFocus } from "./ui";

const DIALOG_ID = "filo-account-dialog";
const MIN_PASSWORD_LENGTH = 8;

export function EmailChangeDialog({ onClose }: { onClose: () => void }) {
  const api = useApi();
  const { t } = useAppData();
  const [newEmail, setNewEmail] = useState("");
  const [password, setPassword] = useState("");
  return (
    <AccountDialog
      title={t("メールアドレスを変更")}
      message={t("新しいアドレスに確認メールを送信します。リンクを開くまでメールアドレスは変わりません。")}
      submitLabel={t("確認メールを送信")}
      busyLabel={t("送信中…")}
      doneMessage={t("確認メールを送信しました。メール内のリンクを開くと変更が完了します。")}
      disabled={!newEmail.trim() || !password}
      onSubmit={() => api.changeEmail(newEmail.trim(), password)}
      onClose={onClose}
    >
      <Field id="account-new-email" label={t("新しいメールアドレス")} type="email" autoComplete="email" value={newEmail} onChange={setNewEmail} />
      <Field id="account-password" label={t("現在のパスワード")} type="password" autoComplete="current-password" value={password} onChange={setPassword} />
    </AccountDialog>
  );
}

export function PasswordChangeDialog({ onClose }: { onClose: () => void }) {
  const api = useApi();
  const { t } = useAppData();
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  return (
    <AccountDialog
      title={t("パスワードを変更")}
      message={t("変更すると、この端末以外からはサインアウトされます。")}
      submitLabel={t("変更する")}
      busyLabel={t("変更中…")}
      doneMessage={t("パスワードを変更しました。")}
      disabled={!current || !password || !confirmation}
      validate={() => {
        if (password.length < MIN_PASSWORD_LENGTH) return t("パスワードは8文字以上で入力してください。");
        return password === confirmation ? null : t("パスワードが一致しません。");
      }}
      onSubmit={() => api.changePassword(current, password)}
      onClose={onClose}
    >
      <Field id="account-password" label={t("現在のパスワード")} type="password" autoComplete="current-password" value={current} onChange={setCurrent} />
      <Field id="account-new-password" label={t("新しいパスワード")} hint={t("8文字以上のパスワード")} type="password" autoComplete="new-password" value={password} onChange={setPassword} />
      <Field id="account-confirm-password" label={t("新しいパスワード（確認）")} type="password" autoComplete="new-password" value={confirmation} onChange={setConfirmation} />
    </AccountDialog>
  );
}

export function AccountDeletionDialog({ onAccepted, onClose }: { onAccepted: (accepted: DeletionAccepted) => void; onClose: () => void }) {
  const api = useApi();
  const { t } = useAppData();
  const [password, setPassword] = useState("");
  return (
    <AccountDialog
      title={t("アカウントを削除しますか？")}
      message={t("この操作は取り消せません。確認のため、現在のパスワードを入力してください。")}
      submitLabel={t("削除する")}
      busyLabel={t("削除中…")}
      danger
      disabled={!password}
      onSubmit={async () => onAccepted(await api.deleteAccount(password))}
      onClose={onClose}
    >
      <Field id="account-password" label={t("現在のパスワード")} type="password" autoComplete="current-password" value={password} onChange={setPassword} />
    </AccountDialog>
  );
}

// A form in a modal that stays open until the server has answered. It shows
// `doneMessage` in place of the form, or leaves closing to `onSubmit`.
function AccountDialog({ title, message, submitLabel, busyLabel, doneMessage, danger, disabled, validate, onSubmit, onClose, children }: {
  title: string;
  message: string;
  submitLabel: string;
  busyLabel: string;
  doneMessage?: string;
  danger?: boolean;
  disabled: boolean;
  validate?: () => string | null;
  onSubmit: () => Promise<void>;
  onClose: () => void;
  children: ReactNode;
}) {
  const { t, language } = useAppData();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A ref keeps `close` stable: the focus trap takes the focus again whenever it changes.
  const busyRef = useRef(false);
  const close = useCallback(() => { if (!busyRef.current) onClose(); }, [onClose]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || disabled) return;
    const invalid = validate?.() ?? null;
    setError(invalid);
    if (invalid) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await onSubmit();
      setDone(doneMessage !== undefined);
    } catch (e) {
      setError(errorMessage(e, language));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <div role="dialog" id={DIALOG_ID} aria-modal="true" aria-labelledby={`${DIALOG_ID}-title`} className="fl-dialog-scrim">
      <FocusTrap key={done ? "done" : "form"} onClose={close} />
      <form className="fl-dialog" onSubmit={(event) => void submit(event)}>
        <div className="fl-dialog-header">
          <h2 id={`${DIALOG_ID}-title`}>{title}</h2>
        </div>
        <p className="fl-dialog-message" role={done ? "status" : undefined}>{done ? doneMessage : message}</p>
        {done ? null : <div className="fl-dialog-fields">{children}</div>}
        {error ? <ErrorBox message={error} /> : null}
        <div className="fl-dialog-actions">
          <Button onClick={close} disabled={busy}>{done ? t("閉じる") : t("キャンセル")}</Button>
          {done ? null : (
            <Button type="submit" kind={danger ? "danger" : "primary"} disabled={busy || disabled} ariaBusy={busy}>
              {busy ? busyLabel : submitLabel}
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}

// Remounted when the form gives way to its result, whose controls differ.
function FocusTrap({ onClose }: { onClose: () => void }) {
  useDialogFocus(true, DIALOG_ID, onClose);
  return null;
}

function Field({ id, label, hint, type, autoComplete, value, onChange }: {
  id: string;
  label: string;
  hint?: string;
  type: "email" | "password";
  autoComplete: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="fl-field">
      <label className="fl-field-label" htmlFor={id}>{label}</label>
      <input id={id} className="fl-input" type={type} required autoComplete={autoComplete} aria-describedby={hint ? `${id}-hint` : undefined} value={value} onChange={(event) => onChange(event.target.value)} />
      {hint ? <span id={`${id}-hint`} className="fl-field-hint">{hint}</span> : null}
    </div>
  );
}
