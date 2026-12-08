// 持股模式的已實現損益紀錄（lib/sell.ts）：賣出時自動新增；可以刪除記錯的紀錄（不會把股數加回去）

import Note from "../Note";
import { fmtMoney, fmtSignedMoney, pnlClass } from "../../lib/format";
import { t } from "../../lib/i18n";
import { realizedSummary, type RealizedTrade } from "../../lib/sell";

interface Props {
  records: RealizedTrade[];
  usdTwd: number;
  redUp: boolean;
  onDelete: (id: string) => void;
}

export default function RealizedCard({ records, usdTwd, redUp, onDelete }: Props) {
  if (records.length === 0) return null;
  const s = realizedSummary(records, usdTwd);
  return (
    <div className="card realized-card">
      <h3 className="section-title">{t("已實現損益")}</h3>
      <p>
        {t("合計")} <b className={`num ${pnlClass(s.totalUsd, redUp)}`}>{fmtSignedMoney(s.totalUsd, "USD")}</b>
        <span className="muted small"> {t("（{0} 筆，賺錢 {1} 筆；台股用最新匯率換成美元）", [s.count, s.wins])}</span>
      </p>
      <div className="table-scroll realized-scroll">
        <table className="data-table">
          <thead>
            <tr>
              <th>{t("日期")}</th>
              <th>{t("代號")}</th>
              <th className="num">{t("股數")}</th>
              <th className="num">{t("成本")}</th>
              <th className="num">{t("成交價")}</th>
              <th className="num">{t("損益")}</th>
              <th aria-label={t("刪除")} />
            </tr>
          </thead>
          <tbody>
            {records.map((r) => (
              <tr key={r.id}>
                <td className="num">{r.date}</td>
                <td>{r.symbol}</td>
                <td className="num">{r.shares}</td>
                <td className="num">{fmtMoney(r.cost, r.currency, 2)}</td>
                <td className="num">{fmtMoney(r.price, r.currency, 2)}</td>
                <td className={`num ${pnlClass(r.pnl, redUp)}`}>{fmtSignedMoney(r.pnl, r.currency)}</td>
                <td>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={t("刪除 {0}", [r.symbol])}
                    onClick={() => window.confirm(t("刪除這筆已實現損益紀錄？（不會把股數加回去）")) && onDelete(r.id)}
                  >
                    ×
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Note>{t("損益 = 賣出股數 ×（成交價 − 平均成本）− 手續費，不含持有期間領到的股利。想完整記錄股利與年化報酬，可以改用「用交易紀錄計算」。")}</Note>
    </div>
  );
}
