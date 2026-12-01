// 再平衡紀錄：每次按「我已照這個建議下單」存一筆（localStorage），看累積手續費與偏離的變化

import { t } from "../../lib/i18n";
import type { RebalanceRecord } from "../../lib/rebalance";

const usd = (v: number) => `US$ ${v.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

export default function HistoryCard({ history, onClear }: { history: RebalanceRecord[]; onClear: () => void }) {
  const totalFee = history.reduce((a, r) => a + r.totalFeeUsd, 0);
  return (
    <section className="card" aria-labelledby="reb-history">
      <h2 id="reb-history" className="section-title">{t("再平衡紀錄")}</h2>
      {history.length === 0 ? (
        <p className="muted">{t("還沒有紀錄。照建議下單後按「我已照這個建議下單」，這裡會記下日期、交易與手續費。")}</p>
      ) : (
        <>
          <p className="small">{t("共 {0} 次・累積手續費 {1}", [history.length, usd(totalFee)])}</p>
          <div className="alloc-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t("日期")}</th>
                  <th>{t("方式")}</th>
                  <th>{t("交易")}</th>
                  <th className="num">{t("手續費")}</th>
                  <th className="num">{t("最大偏離（前 → 後）")}</th>
                </tr>
              </thead>
              <tbody>
                {[...history].reverse().map((r) => (
                  <tr key={r.id}>
                    <td>{r.date}</td>
                    <td>{r.mode === "full" ? t("完整再平衡") : t("只用新資金")}</td>
                    <td className="reb-hist-trades">{r.trades.map((x) => `${x.side === "buy" ? t("買") : t("賣")} ${x.symbol} ${x.shares}`).join("、") || "—"}</td>
                    <td className="num">{usd(r.totalFeeUsd)}</td>
                    <td className="num">{t("{0} → {1} 百分點", [r.maxDevBefore.toFixed(1), r.maxDevAfter.toFixed(1)])}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button type="button" className="btn-link" onClick={() => window.confirm(t("確定要清除所有再平衡紀錄？")) && onClear()}>
            {t("清除紀錄")}
          </button>
        </>
      )}
    </section>
  );
}
