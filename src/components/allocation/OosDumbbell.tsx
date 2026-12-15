// 樣本外驗證的「練習 → 考試」圖：每個方法一列，空心圈＝訓練期（練習）年化報酬、實心點＝測試期（考試）年化報酬
// 兩點之間的線越長＝「事後看很好、實際掉很多」，一眼就看出哪個方法過度配適歷史（老師：多用圖）。
// 用 div 畫（lib/barScale.ts），手機自動縮放；數字寫在左邊名稱下面，不會和點重疊。顏色只標方法，文字一律用文字色。

import { barScale } from "../../lib/barScale";
import { t } from "../../lib/i18n";
import type { OosRow } from "../../lib/outOfSample";

export const OOS_META: Record<OosRow["key"], { name: string; slot: "s1" | "s2" | "s3" | "s4" }> = {
  market: { name: "市值權重", slot: "s1" },
  mvo: { name: "MVO", slot: "s2" },
  bl: { name: "Black–Litterman", slot: "s3" },
  equal: { name: "等權重 1/N", slot: "s4" },
};

const pct = (v: number) => `${v < 0 ? "−" : ""}${Math.abs(v * 100).toFixed(1)}%`;

export default function OosDumbbell({ rows }: { rows: OosRow[] }) {
  const s = barScale(rows.flatMap((r) => [r.inSample.ann, r.outSample.ann]));
  return (
    <figure className="mini-chart" aria-label={t("練習 → 考試：每個方法的年化報酬")}>
      <figcaption className="mini-legend">
        <span>
          <i className="mini-ring" aria-hidden="true" /> {t("練習（訓練期）")}
        </span>
        <span>
          <i className="mini-dot" aria-hidden="true" /> {t("考試（沒看過的期間）")}
        </span>
      </figcaption>
      <div className="mini-rows">
        {rows.map((r) => {
          const a = s.pos(r.inSample.ann);
          const b = s.pos(r.outSample.ann);
          const color = `var(--${OOS_META[r.key].slot})`;
          return (
            <div key={r.key} className="mini-row" title={t("{0}：練習 {1} → 考試 {2}", [t(OOS_META[r.key].name), pct(r.inSample.ann), pct(r.outSample.ann)])}>
              <div className="mini-name">
                <b>{t(OOS_META[r.key].name)}</b>
                <span className="muted small num">
                  {pct(r.inSample.ann)} → {pct(r.outSample.ann)}
                </span>
              </div>
              <div className="mini-track">
                <span className="mini-zero" style={{ left: `${s.zero}%` }} aria-hidden="true" />
                <span className="mini-link" style={{ left: `${Math.min(a, b)}%`, width: `${Math.abs(a - b)}%`, background: color }} aria-hidden="true" />
                <span className="mini-ring" style={{ left: `${a}%`, borderColor: color }} aria-hidden="true" />
                <span className="mini-dot" style={{ left: `${b}%`, background: color }} aria-hidden="true" />
              </div>
            </div>
          );
        })}
      </div>
      <div className="mini-axis muted small" aria-hidden="true">
        <span style={{ left: `${s.zero}%` }}>0%</span>
      </div>
    </figure>
  );
}
