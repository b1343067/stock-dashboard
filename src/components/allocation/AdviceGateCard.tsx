// 建議前檢查（lib/adviceGate.ts）＋可審查的建議單下載（lib/adviceRecord.ts）＋這個網站的自主程度
// 課程第 12 單元：建議流程從客戶資料開始；資料缺漏、過期、矛盾時要補問或暫停個人化建議，不能自己假設。

import Note from "../Note";
import { isBlocked, type GateIssue } from "../../lib/adviceGate";
import { t } from "../../lib/i18n";

interface Props {
  issues: GateIssue[];
  /** 問卷沒有日期或已過期：使用者確認「資料仍正確」 */
  onConfirmKyc: () => void;
  onDownload: (() => void) | null;
}

export default function AdviceGateCard({ issues, onConfirmKyc, onDownload }: Props) {
  const blocked = isBlocked(issues);
  const canConfirm = issues.some((i) => i.id === "kyc-expired" || i.id === "kyc-no-date");
  // 沒有問題：只留一行＋下載按鈕，不要一大塊
  if (issues.length === 0)
    return (
      <div className="advice-gate is-ok" role="status">
        <span>{t("✓ 建議前檢查通過")}</span>
        {onDownload && (
          <button type="button" className="btn-link" onClick={onDownload}>
            {t("📄 下載建議單")}
          </button>
        )}
      </div>
    );
  return (
    <div className={`advice-gate${blocked ? " is-blocked" : ""}`} role="status">
      <h3 className="alloc-sub">{blocked ? t("⏸ 暫停個人化建議") : issues.length ? t("⚠ 建議前檢查：請先確認") : t("✓ 建議前檢查通過")}</h3>
      {issues.length > 0 && (
        <ul>
          {issues.map((i) => (
            <li key={i.id} className={`gate-${i.level}`}>
              <b>{i.level === "block" ? t("暫停") : t("提醒")}</b> {t(i.text, i.params.map((p) => (typeof p === "string" ? t(p) : p)))}
            </li>
          ))}
        </ul>
      )}
      {blocked && <p className="small">{t("下面仍會顯示計算結果供參考，但「存成目標配置」的按鈕會先停用，直到問題解決。")}</p>}
      <div className="toolbar">
        {canConfirm && (
          <button type="button" className="btn-primary" onClick={onConfirmKyc}>
            {t("我的資料仍然正確（重新確認）")}
          </button>
        )}
        {onDownload && (
          <button type="button" className="btn-ghost" onClick={onDownload}>
            {t("📄 下載建議單")}
          </button>
        )}
      </div>
      <Note>
        {t("自主程度 L2（協作者）：網站負責算建議並說明理由，決定和下單都由你自己做。網站唯讀，不連接任何券商帳戶，不會自動交易。建議單記錄當時的輸入、假設、版本與檢查結果，方便日後對照；它不是交易指令。")}
      </Note>
    </div>
  );
}
