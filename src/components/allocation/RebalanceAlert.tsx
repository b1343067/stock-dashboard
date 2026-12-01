// 投資組合頁上方的再平衡提醒：只有「核心」持股偏離目標配置超過緊急門檻時才出現（平常不打擾）
// 目標配置與門檻設定都從 localStorage 讀（資產配置頁存的）；沒有目標配置就什麼都不顯示。

import { sanitizeTarget, KEY_REBALANCE, KEY_TARGET } from "../../lib/allocationStore";
import { t } from "../../lib/i18n";
import type { Holding, Quote } from "../../lib/portfolio";
import { currentDrift, sanitizeRebalanceSettings } from "../../lib/rebalance";
import { REBALANCE_HREF } from "../../lib/route";
import { readStorage } from "../../lib/storage";

export default function RebalanceAlert({ holdings, quotes, usdTwd }: { holdings: Holding[]; quotes: Record<string, Quote>; usdTwd: number | undefined }) {
  const target = sanitizeTarget(readStorage<unknown>(KEY_TARGET, null));
  if (!target || !usdTwd) return null;
  const s = sanitizeRebalanceSettings(readStorage<unknown>(KEY_REBALANCE, null));
  const values: Record<string, number> = {};
  for (const h of holdings) {
    const q = quotes[h.symbol];
    if (h.type !== "core" || !q) continue;
    values[h.symbol] = (values[h.symbol] ?? 0) + (h.shares * q.price) / (q.currency === "TWD" ? usdTwd : 1);
  }
  // 累積的現金也算進組合總市值（和再平衡頁同一個口徑）
  const d = currentDrift(target.weights, values, s, s.cashUsd);
  if (!d.emergency) return null;
  const list = d.rows
    .filter((r) => r.status === "emergency")
    .map((r) => `${r.symbol} ${r.dev >= 0 ? "+" : ""}${(r.dev * 100).toFixed(1)}`)
    .join("、");
  return (
    <div className="banner reb-alert" role="alert">
      <b>{t("⚠️ 偏離超過緊急門檻（±{0} 個百分點）", [s.emergencyPct])}</b>
      <span>{list}</span>
      <a className="btn-link" href={REBALANCE_HREF}>
        {t("看再平衡建議 →")}
      </a>
    </div>
  );
}
