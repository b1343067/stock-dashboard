// 資產配置：「我的組合 vs 建議」（計算在 lib/myPortfolio.ts）
// 把使用者實際的持股和 Black–Litterman 的建議放在一起：預期報酬、風險、差最多的資產，
// 最後給兩個選擇：照建議慢慢調（存成目標 → 再平衡會算要買賣什麼）或維持現在的配置。

import type { TargetSource } from "../../lib/allocationStore";
import { t } from "../../lib/i18n";
import { biggestGaps } from "../../lib/myPortfolio";
import type { PortfolioSummary } from "../../lib/robo";
import { REBALANCE_HREF } from "../../lib/route";

interface Props {
  tickers: string[];
  mine: { w: number[]; outside: string[]; outsideWeight: number };
  mineSummary: PortfolioSummary;
  bl: number[];
  blSummary: PortfolioSummary;
  targetSource: TargetSource | null;
  onSaveBl: () => void;
  onKeepMine: () => void;
  /** 建議前檢查沒通過：暫停「存成目標配置」 */
  locked?: boolean;
}

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
const pp = (v: number) => `${v >= 0 ? "+" : "−"}${Math.abs(v * 100).toFixed(1)}`;

export default function MyPortfolioCompare({ tickers, mine, mineSummary, bl, blSummary, targetSource, onSaveBl, onKeepMine, locked = false }: Props) {
  const gaps = biggestGaps(tickers, mine.w, bl);
  const sharpe = (s: PortfolioSummary) => (s.sharpe === null ? "—" : s.sharpe.toFixed(2));
  return (
    <div className="my-compare">
      <h3 className="alloc-sub">{t("🧩 我的組合 vs 建議")}</h3>
      <div className="my-compare-grid">
        <div>
          <span className="muted small">{t("我的組合（現在）")}</span>
          <b className="num">{t("預期 {0}・波動 {1}", [pct(mineSummary.ret), pct(mineSummary.vol)])}</b>
          <span className="muted small num">{t("夏普值 {0}・有效資產數 {1}", [sharpe(mineSummary), mineSummary.effective.toFixed(1)])}</span>
        </div>
        <div>
          <span className="muted small">{t("Black–Litterman 建議")}</span>
          <b className="num">{t("預期 {0}・波動 {1}", [pct(blSummary.ret), pct(blSummary.vol)])}</b>
          <span className="muted small num">{t("夏普值 {0}・有效資產數 {1}", [sharpe(blSummary), blSummary.effective.toFixed(1)])}</span>
        </div>
      </div>
      {mine.outside.length > 0 && (
        <p className="warn-text small">
          {t("你的持股有 {0} 不在資產清單（{1}），比較時先拿掉；在上面把資產清單切換成「我的持股」就能全部納入。", [pct(mine.outsideWeight), mine.outside.join("、")])}
        </p>
      )}
      {gaps.length === 0 ? (
        <p>{t("你的組合和建議幾乎一樣（每一檔差不到 1 個百分點）。")}</p>
      ) : (
        <>
          <p className="small">{t("差最多的資產（我的 → 建議）：")}</p>
          <ul className="my-gaps">
            {gaps.map((g) => (
              <li key={g.symbol} className="num">
                <b>{g.symbol}</b> {pct(g.mine)} → {pct(g.suggested)}（{t("{0} 個百分點", [pp(g.diff)])}）
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="muted small">
        {t("預期報酬都用同一套 Black–Litterman 假設計算，才能公平比較；回測顯示預期報酬誤差很大，請把重點放在風險和分散程度。")}
      </p>
      <div className="toolbar my-compare-actions">
        {targetSource === "bl" ? (
          <span className="wf-done">{t("✓ 目標配置已是 BL 建議")}</span>
        ) : (
          <button type="button" className="btn-primary" onClick={onSaveBl} disabled={locked} title={locked ? t("建議前檢查沒通過，先暫停") : undefined}>
            {t("照建議慢慢調：存成目標配置")}
          </button>
        )}
        {targetSource === "current" ? (
          <span className="wf-done">{t("✓ 目標配置是維持現在")}</span>
        ) : (
          <button type="button" className="btn-ghost" onClick={onKeepMine} disabled={locked}>
            {t("維持現在的配置")}
          </button>
        )}
        <a className="btn-ghost btn-link-as-button" href={REBALANCE_HREF}>
          {t("去再平衡看要買賣什麼 →")}
        </a>
      </div>
      <p className="hint">{t("存成目標配置後，「再平衡」會用你的實際持股算出要買賣什麼，並考慮手續費與容忍區間；可以選「只用新資金」，每月投入時慢慢補，不一定要賣。")}</p>
    </div>
  );
}
