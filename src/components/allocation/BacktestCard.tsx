// 再平衡政策的歷史回測（展開才計算）：日曆式（每月、每季）、混合式、門檻式 × 三種目的地、只用新資金
// 起始金額用目前的組合市值（沒有就 1 萬美元），每月投入用目前的設定；成本模型、整股、最低交易規則都和建議一樣。

import Note from "../Note";
import BiasChecklist from "../BiasChecklist";
import { useMemo, useState } from "react";
import { t } from "../../lib/i18n";
import type { RebalanceAsset, RebalanceSettings } from "../../lib/rebalance";
import { bestValue, compareStrategies, specKey, type Rule } from "../../lib/rebalanceBacktest";
import { DEST_LABEL } from "./RebalanceSettingsForm";

export const RULE_SHORT: Record<Rule, string> = {
  calendarMonthly: "日曆式・每月",
  calendarQuarterly: "日曆式・每季",
  hybrid: "混合式・每月檢查",
  threshold: "門檻式・每天檢查",
  cashOnly: "只用新資金",
};
const DEST_SHORT: Record<RebalanceSettings["destination"], string> = { target: "回到目標", edge: "回到邊界", partial: "部分回復 {0}%" };

interface Props {
  dates: string[];
  closes: number[][];
  assets: Pick<RebalanceAsset, "symbol" | "currency" | "isEtf" | "target" | "dailyVol" | "advUsd">[];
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
      <summary className="section-title">{t("📈 回測：哪一種再平衡政策最划算？")}</summary>
      {!results ? (
        <p className="muted">{p.dates.length > 60 ? t("計算中…") : t("價格資料不足，無法回測。")}</p>
      ) : (
        <>
          <p className="muted small">
            {t("期間 {0} ～ {1}・起始 {2}・每月投入 {3}・目標配置、容忍區間與成本用目前的設定", [p.dates[0], p.dates[p.dates.length - 1], usd(p.initialUsd), usd(p.monthlyUsd)])}
          </p>
          <div className="alloc-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t("規則")}</th>
                  <th>{t("目的地")}</th>
                  <th className="num">{t("年化報酬")}</th>
                  <th className="num">{t("波動")}</th>
                  <th className="num">{t("最大回撤")}</th>
                  <th className="num">{t("交易次數")}</th>
                  <th className="num">{t("年化週轉率（單邊）")}</th>
                  <th className="num">{t("全部成本")}</th>
                  <th className="num">{t("平均最大偏離")}</th>
                  <th className="num">{t("緊急天數")}</th>
                  <th className="num">{t("期末市值")}</th>
                </tr>
              </thead>
              <tbody>
                {results.map((r) => {
                  const k = specKey(r.spec);
                  const banded = r.spec.rule === "hybrid" || r.spec.rule === "threshold";
                  return (
                    <tr key={k} className={k === best ? "reb-best" : ""}>
                      <td>
                        {t(RULE_SHORT[r.spec.rule])}
                        {k === best && <span className="reb-best-tag">{t("最划算")}</span>}
                      </td>
                      <td title={banded ? t(DEST_LABEL[r.spec.destination], [p.settings.partialPct]) : undefined}>{banded ? t(DEST_SHORT[r.spec.destination], [p.settings.partialPct]) : "—"}</td>
                      <td className="num">{pct(r.annReturn, 2)}</td>
                      <td className="num">{pct(r.vol)}</td>
                      <td className="num">{pct(r.maxDrawdown)}</td>
                      <td className="num">{r.trades}</td>
                      <td className="num">{pct(r.turnover)}</td>
                      <td className="num">{usd(r.costs)}</td>
                      <td className="num">{t("{0} 百分點", [r.avgMaxDev.toFixed(1)])}</td>
                      <td className="num">{r.emergencyDays}</td>
                      <td className="num">{usd(r.finalValue)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Note>
            {t("「最划算」：年化報酬和最高的差 0.3 個百分點以內的，選全部成本（手續費＋價差＋衝擊）最低的。平均最大偏離 = 每個月檢查時偏離目標最多的那一檔；緊急天數 = 有資產偏離超過緊急門檻的交易日數（門檻式每天檢查，比較不會漏掉）。所有方式的新資金都用同樣規則投入，差別只在什麼時候賣、賣到哪裡。")}
          </Note>
          <Note>{t("報酬用時間加權計算（不受每月投入影響）；價格是含息的還原價格，沒有扣股利預扣稅；市場衝擊用最近的流動性估計。過去的結果不代表未來。")}</Note>
          <BiasChecklist context="rebalance" />
        </>
      )}
    </details>
  );
}
