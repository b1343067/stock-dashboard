// 樣本外驗證的「練習 vs 考試」圖：每個方法兩條橫條，淡的＝訓練期（練習）年化報酬、實的＝測試期（考試）年化報酬
// 原本是啞鈴圖（空心圈 → 實心點），使用者看不懂（要先知道哪個圈是哪個、而且是從右往左讀），
// 改成兩條並排的長條、數字直接寫在旁邊：淡的長、實的短＝「事後看很好、實際掉很多」。
// 用 div 畫（lib/barScale.ts），手機自動縮放。顏色只標方法，文字一律用文字色。

import { barScale, barSpan } from "../../lib/barScale";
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
  const s = barScale(rows.flatMap((r) => [r.inSample.ann, r.outSample.ann]), [], 0.02);
  const bar = (v: number, color: string, faded: boolean, label: string) => {
    const { left, width } = barSpan(s, v);
    return (
      <div className="oos-bar-row">
        <span className="muted small oos-bar-kind">{label}</span>
        <div className="mini-track">
          <span className="mini-zero" style={{ left: `${s.zero}%` }} aria-hidden="true" />
          <span className={`mini-bar${faded ? " mini-bar-faded" : ""}`} style={{ left: `${left}%`, width: `${width}%`, background: color }} aria-hidden="true" />
        </div>
        <span className="num small oos-bar-val">{pct(v)}</span>
      </div>
    );
  };
  return (
    <figure className="mini-chart" aria-label={t("練習 vs 考試：每個方法的年化報酬")}>
      <p className="muted small mini-howto">{t("怎麼看：每個方法上面是「練習」、下面是「考試」的年化報酬。兩條差越多，代表這個方法只會背答案。")}</p>
      <div className="mini-rows">
        {rows.map((r) => {
          const color = `var(--${OOS_META[r.key].slot})`;
          const drop = r.inSample.ann - r.outSample.ann;
          return (
            <div key={r.key} className="mini-row" title={t("{0}：練習 {1} → 考試 {2}", [t(OOS_META[r.key].name), pct(r.inSample.ann), pct(r.outSample.ann)])}>
              <div className="mini-name">
                <b>{t(OOS_META[r.key].name)}</b>
                <span className="muted small">{drop > 0 ? t("掉了 {0} 個百分點", [(drop * 100).toFixed(1)]) : t("沒有變差")}</span>
              </div>
              <div className="oos-bars">
                {bar(r.inSample.ann, color, true, t("練習"))}
                {bar(r.outSample.ann, color, false, t("考試"))}
              </div>
            </div>
          );
        })}
      </div>
    </figure>
  );
}
