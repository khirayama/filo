import { useEffect, useState } from "react";
import { bundledAssetLicenses, openSourceLicenses, type License } from "../lib/licenses";
import { useAppData } from "./AppDataContext";
import { Button, ErrorBox, Spinner, useDialogFocus } from "./ui";

const DIALOG_ID = "filo-licenses-dialog";

export type LicenseKind = "openSource" | "bundledAssets";

export function LicensesDialog({ kind, onClose }: { kind: LicenseKind; onClose: () => void }) {
  const { t } = useAppData();
  const [licenses, setLicenses] = useState<License[] | null>(null);
  const [failed, setFailed] = useState(false);
  useDialogFocus(true, DIALOG_ID, onClose);

  useEffect(() => {
    const load = kind === "openSource" ? openSourceLicenses : bundledAssetLicenses;
    load().then(setLicenses, () => setFailed(true));
  }, [kind]);

  return (
    <div role="dialog" id={DIALOG_ID} aria-modal="true" aria-labelledby={`${DIALOG_ID}-title`} className="fl-dialog-scrim">
      <div className="fl-dialog fl-dialog--wide">
        <div className="fl-dialog-header">
          <h2 id={`${DIALOG_ID}-title`}>{kind === "openSource" ? t("オープンソースライセンス") : t("同梱アセット")}</h2>
        </div>
        {failed ? <ErrorBox message={t("ライセンス情報を読み込めませんでした。")} /> : null}
        {!failed && !licenses ? <Spinner /> : null}
        {licenses?.map((license) => (
          <details key={`${license.name} ${license.detail}`} className="fl-license">
            <summary>{license.name} <small>{license.detail}</small></summary>
            {license.source ? <a href={license.source} target="_blank" rel="noreferrer">{license.source}</a> : null}
            {license.text ? <pre>{license.text}</pre> : null}
          </details>
        ))}
        <div className="fl-dialog-actions">
          <Button onClick={onClose}>{t("閉じる")}</Button>
        </div>
      </div>
    </div>
  );
}
