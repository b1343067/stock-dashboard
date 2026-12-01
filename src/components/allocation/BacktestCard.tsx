// 四種再平衡做法的歷史回測（展開才計算）：每月、每季、超過門檻才做、只用新資金
// 起始金額用目前核心持股的市值（沒有就 1 萬美元），每月投入用目前的設定；手續費、整股、最低交易規則都一樣。

import { useMemo, useState } from "react";
import { t } from "../../lib/i18n";
import type { RebalanceAsset, RebalanceSettings } from "../../lib/rebalance";
import { bestValue, compareStrategies, type Strategy } from "../../lib/rebalanceBacktest";

export const STRATEGY_LABEL: Record<Strategy, string> = { monthly: "每月再平衡", quarterly: "每季再平衡", threshold: "超過門檻才再平衡", cashOnly: "只用新資金" };

interface Props {
  dates: string[];
  closes: number[][];
  assets: Pick<RebalanceAsset, "symbol" | "currency" | "isEtf" | "target">[];
  initialUsd: number;
  monthlyUsd: number;
  settings: RebalanceSettings;
  usdTwd: number;
}

const pct = (v: number, d = 1) => `${(v * 100).toFixed(d)}%`;
const usd = (v: number) => `US$ ${Math.round(v).toLocaleString("en-US")}`;

export default function BacktestCard(p: Props) {
  const [open, setOpen] = useState(false);
  const results = useMemo(
    () => (open && p.dates.length > 60 ? compareStrategies({ dates: p.dates, closes: p.closes, assets: p.assets, initialUsd: p.initialUsd, monthlyUsd: p.monthlyUsd, settings: p.settings, usdTwd: p.usdTwd }) : null),
    // 父元件每次輸入都會重新 render：只有真正影響結果的東西變了才重算
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [open, p.dates.length, p.dates[0], p.initialUsd, p.monthlyUsd, p.usdTwd, JSON.stringify(p.settings), p.assets.map((a) => `${a.symbol}:${a.target}`).join()],
  );
  const best = results ? bestValue(results) : null;
  return (
    <details className="card alloc-details reb-bt" onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary className="section-title">{t("📈 回測：哪一種再平衡方式最划算？")}</summary>
      {!results ? (
        <p className="muted">{p.dates.length > 60 ? t("計算中…") : t("價格資料不足，無法回測。")}</p>
      ) : (
        <>
          <p className="muted small">
            {t("期間 {0} ～ {1}・起始 {2}・每月投入 {3}・目標配置與手續費用目前的設定", [p.dates[0], p.dates[p.dates.length - 1], usd(p.initialUsd), usd(p.monthlyUsd)])}
          </p>
          <div className="alloc-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t("方式")}</th>
                  <th className="num">{t("年化報酬")}</th>
                  <th className="num">{t("波動")}</th>
                  <th className="num">{t("最大回撤")}</th>
                  <th className="num">{t("交易次數")}</th>
                  <th className="num">{t("總手續費")}</th>
                  <th className="num">{t("平均最大偏離")}</th>
                  <th className="num">{t("期末市值")}</th>
                </tr>
              </thead>
              <tbody>
                {results.map((r) => (
                  <tr key={r.strategy} className={r.strategy === best ? "reb-best" : ""}>
                    <td>
                      {t(STRATEGY_LABEL[r.strategy])}
                      {r.strategy === best && <span className="reb-best-tag">{t("最划算")}</span>}
                    </td>
                    <td className="num">{pct(r.annReturn, 2)}</td>
                    <td className="num">{pct(r.vol)}</td>
                    <td className="num">{pct(r.maxDrawdown)}</td>
                    <td className="num">{r.trades}</td>
                    <td className="num">{usd(r.fees)}</td>
                    <td className="num">{t("{0} 百分點", [r.avgMaxDev.toFixed(1)])}</td>
                    <td className="num">{usd(r.finalValue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="hint">
            {t("「最划算」：年化報酬和最高的差 0.3 個百分點以內時，選交易次數最少的。平均最大偏離 = 每個月檢查時偏離目標最多的那一檔（越小越守得住目標）。四種方式的新資金都用同樣規則投入（買最低於目標的），差別只在什麼時候賣出調回目標。")}
          </p>
          <p className="hint">{t("報酬用時間加權計算（不受每月投入影響）；價格是含息的還原價格，沒有扣股利預扣稅。過去的結果不代表未來。")}</p>
        </>
      )}
    </details>
  );
}
