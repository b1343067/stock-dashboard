// 壓力測試的長條圖：每個情境一組橫條（每個組合一條），往左＝虧損；虛線＝你的風險屬性能承受的虧損
// 超過虛線的長條旁邊標 ⚠（不用紅綠，避免和漲跌色混淆）。所有情境用同一個刻度，長短可以直接比。

import { barScale, barSpan } from "../../lib/barScale";
import { t } from "../../lib/i18n";
import type { StressRow } from "../../lib/stressTest";

// 我的組合和權重比較圖一樣用 s4、BL 用 s3；目標配置用 s1
const SLOT: Record<string, "s1" | "s2" | "s3" | "s4"> = { 我的組合: "s4", 目標配置: "s1", "Black–Litterman": "s3" };
const slotOf = (name: string, i: number) => SLOT[name] ?? (["s1", "s2", "s3", "s4"] as const)[i % 4];
const pct = (v: number) => `${v < 0 ? "−" : "+"}${Math.abs(v * 100).toFixed(1)}%`;

export default function StressBars({ rows, names, tol }: { rows: StressRow[]; names: string[]; tol?: number }) {
  const values = rows.flatMap((r) => names.map((n) => r.result[n]).filter((v): v is number => v !== undefined));
  const s = barScale(values, tol !== undefined ? [-tol] : [], 0.04);
  const tolPos = tol !== undefined ? s.pos(-tol) : null;
  return (
    <figure className="mini-chart" aria-label={t("壓力測試：每個情境的虧損")}>
      <figcaption className="mini-legend">
        {names.map((n, i) => (
          <span key={n}>
            <i className="mini-swatch" style={{ background: `var(--${slotOf(n, i)})` }} aria-hidden="true" /> {t(n)}
          </span>
        ))}
        {tol !== undefined && (
          <span>
            <i className="mini-tol-key" aria-hidden="true" /> {t("你能承受的虧損（{0}）", [`−${Math.round(tol * 100)}%`])}
          </span>
        )}
      </figcaption>
      {rows.map((r) => (
        <div key={r.scenario.id} className="stress-group">
          <div className="stress-group-name">
            <b>{t(r.scenario.name)}</b> <span className="muted small">{r.scenario.kind === "historical" ? t("歷史") : t("假設")}</span>
          </div>
          {names.map((n, i) => {
            const v = r.result[n];
            if (v === undefined) return null;
            const over = tol !== undefined && -v > tol;
            const { left, width } = barSpan(s, v);
            return (
              <div key={n} className="stress-bar-row" title={`${t(n)}：${pct(v)}`}>
                <div className="mini-track">
                  <span className="mini-zero" style={{ left: `${s.zero}%` }} aria-hidden="true" />
                  {tolPos !== null && <span className="mini-tol" style={{ left: `${tolPos}%` }} aria-hidden="true" />}
                  <span className="mini-bar" style={{ left: `${left}%`, width: `${width}%`, background: `var(--${slotOf(n, i)})` }} aria-hidden="true" />
                </div>
                <span className="num small stress-bar-val">
                  {over && <span aria-label={t("超出承受度")}>⚠ </span>}
                  <span className="sr-only">{t(n)} </span>
                  {pct(v)}
                </span>
              </div>
            );
          })}
        </div>
      ))}
    </figure>
  );
}
