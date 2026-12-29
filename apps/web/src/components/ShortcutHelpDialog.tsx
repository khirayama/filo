import { NAVIGATION_SHORTCUTS } from "../lib/articleShortcuts";
import { useAppData } from "./AppDataContext";
import { IconButton, useDialogFocus } from "./ui";

const DIALOG_ID = "filo-shortcut-help";

const ARTICLE_LINES = [
  "J / ↓  次の記事",
  "K / ↑  前の記事",
  "Enter / O  記事を開く",
  "V  元記事を開く",
  "M  既読／未読",
  "S  リーディングリストに追加",
  "B  ブックマーク",
  "R  更新",
  "Shift+A  すべて既読",
];

export function ShortcutHelpDialog({ onClose }: { onClose: () => void }) {
  const { t } = useAppData();
  useDialogFocus(true, DIALOG_ID, onClose);
  // A catalog line is "keys", two spaces, then what they do.
  const line = (source: string) => t(source).split("  ") as [string, string];

  return (
    <div role="dialog" id={DIALOG_ID} aria-modal="true" aria-labelledby={`${DIALOG_ID}-title`} onClick={onClose} className="fl-dialog-scrim">
      <div onClick={(event) => event.stopPropagation()} className="fl-dialog">
        <div className="fl-dialog-header">
          <h2 id={`${DIALOG_ID}-title`}>{t("キーボードショートカット")}</h2>
          <IconButton icon="close" label={t("閉じる")} onClick={onClose} />
        </div>
        <ShortcutTable title={t("記事一覧")} rows={ARTICLE_LINES.map(line)} />
        <ShortcutTable
          title={t("すべての画面")}
          rows={[
            ...NAVIGATION_SHORTCUTS.map(({ key, label }): [string, string] => [key, t(label)]),
            line("Esc  閉じる／戻る"),
            line("?  ショートカット一覧を表示"),
          ]}
        />
      </div>
    </div>
  );
}

function ShortcutTable({ title, rows }: { title: string; rows: [string, string][] }) {
  return (
    <table className="fl-shortcuts">
      <caption>{title}</caption>
      <tbody>
        {rows.map(([keys, action]) => (
          <tr key={keys}>
            <th scope="row">
              {keys.split(" / ").map((key) => <kbd key={key}>{key}</kbd>)}
            </th>
            <td>{action}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
