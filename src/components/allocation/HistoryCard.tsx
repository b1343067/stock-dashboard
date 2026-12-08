// 再平衡紀錄：每次按「我已照這個建議下單」存一筆（localStorage），看累積成本與偏離的變化
// 每一筆交易可以事後填「實際成交價」：累積自己的成交資料，用來檢驗成本模型（價差＋衝擊的估計）準不準。

import Note from "../Note";
import { t } from "../../lib/i18n";
import { realizedSlippage, type RebalanceRecord } from "../../lib/rebalance";

const usd = (v: number) => `US$ ${v.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

export default function HistoryCard({ history, onChange }: { history: RebalanceRecord[]; onChange: (h: RebalanceRecord[]) => void }) {
  const totalFee = history.reduce((a, r) => a + r.totalFeeUsd, 0);
  const slip = realizedSlippage(history);
  const setFill = (id: string, k: number, raw: string) => {
    const v = Number(raw);
    onChange(
      history.map((r) =>
        r.id !== id
          ? r
          : {
              ...r,
              trades: r.trades.map((tr, j) => {
                if (j !== k) return tr;
                const next = { ...tr };
                if (raw !== "" && v > 0) next.fillPriceUsd = v;
                else delete next.fillPriceUsd;
                return next;
              }),
            },
      ),
    );
  };
  return (
    <section className="card" aria-labelledby="reb-history">
      <h2 id="reb-history" className="section-title">{t("再平衡紀錄")}</h2>
      {history.length === 0 ? (
        <p className="muted">{t("還沒有紀錄。照建議下單後按「我已照這個建議下單」，這裡會記下日期、交易與成本。")}</p>
      ) : (
        <>
          <p className="small">{t("共 {0} 次・累積交易成本 {1}", [history.length, usd(totalFee)])}</p>
          <div className="alloc-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t("日期")}</th>
                  <th>{t("方式")}</th>
                  <th>{t("交易")}</th>
                  <th className="num">{t("交易成本")}</th>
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

          <details className="alloc-details">
            <summary>{t("填實際成交價（檢驗成本模型）")}</summary>
            <Note>{t("填下單後實際的成交價（美元；台股請換算成美元）。買進成交價比建議價高、賣出比建議價低，差距就是實際付出的價差與滑價。")}</Note>
            {[...history].reverse().map((r) =>
              r.trades.length === 0 ? null : (
                <div key={r.id} className="reb-fill">
                  <b className="small">{r.date}</b>
                  <div className="alloc-target-grid">
                    {r.trades.map((tr, k) => (
                      <label key={k} className="field">
                        <span>
                          {tr.side === "buy" ? t("買") : t("賣")} {tr.symbol}（{t("建議 {0}", [tr.priceUsd.toFixed(2)])}）
                        </span>
                        <input
                          className="text-input num"
                          type="number"
                          inputMode="decimal"
                          min="0"
                          step="0.01"
                          aria-label={t("{0} {1} 的實際成交價", [r.date, tr.symbol])}
                          value={tr.fillPriceUsd ?? ""}
                          onChange={(e) => setFill(r.id, k, e.target.value)}
                        />
                      </label>
                    ))}
                  </div>
                </div>
              ),
            )}
            <p className="small reb-slip">
              {slip.n === 0
                ? t("還沒有填任何實際成交價。")
                : t("已填 {0} 筆：實際滑價平均 {1} bps，模型估計 {2} bps（依成交金額加權）。資料累積夠多（例如 30 筆以上）之後，才能訓練更好的成本預估模型，並和這個簡單模型比較。", [
                    slip.n,
                    slip.avgBps!.toFixed(1),
                    slip.estBps!.toFixed(1),
                  ])}
            </p>
          </details>

          <button type="button" className="btn-link" onClick={() => window.confirm(t("確定要清除所有再平衡紀錄？")) && onChange([])}>
            {t("清除紀錄")}
          </button>
        </>
      )}
    </section>
  );
}
