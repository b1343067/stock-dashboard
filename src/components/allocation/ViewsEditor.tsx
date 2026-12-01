// 第 3 步：Black–Litterman 的投資人觀點（最多 3 個）
// 絕對觀點：「A 的年化報酬為 Q%」；相對觀點：「A 的年化報酬比 B 高 Q%」。信心越高，結果越貼近觀點。

import { t } from "../../lib/i18n";
import type { View } from "../../lib/robo";

interface Props {
  views: View[];
  tickers: string[];
  onChange: (v: View[]) => void;
}

export default function ViewsEditor({ views, tickers, onChange }: Props) {
  const set = (i: number, patch: Partial<View>) => onChange(views.map((v, k) => (k === i ? { ...v, ...patch } : v)));
  const num = (s: string, fallback: number) => {
    const v = Number(s);
    return Number.isFinite(v) ? v : fallback;
  };
  return (
    <section className="card" aria-labelledby="alloc-views">
      <h2 id="alloc-views" className="section-title">{t("③ 我的市場觀點（Black–Litterman）")}</h2>
      <p className="hint alloc-lead">{t("絕對觀點：「A 的年化報酬為 Q%」；相對觀點：「A 的年化報酬比 B 高 Q%」。信心水準越高，結果越貼近您的觀點；越低越貼近市場均衡。")}</p>
      {views.map((v, i) => (
        <div key={i} className={`alloc-view${v.on ? "" : " is-off"}`}>
          <label className="alloc-view-on">
            <input type="checkbox" checked={v.on} onChange={(e) => set(i, { on: e.target.checked })} />
            <span>{t("觀點 {0}", [i + 1])}</span>
          </label>
          <label className="field">
            <span>{t("類型")}</span>
            <select value={v.type} onChange={(e) => set(i, { type: e.target.value === "rel" ? "rel" : "abs" })} disabled={!v.on}>
              <option value="abs">{t("絕對觀點")}</option>
              <option value="rel">{t("相對觀點")}</option>
            </select>
          </label>
          <label className="field">
            <span>{t("資產 A")}</span>
            <select value={v.a} onChange={(e) => set(i, { a: e.target.value })} disabled={!v.on}>
              {tickers.map((tk) => (
                <option key={tk}>{tk}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>{t("資產 B")}</span>
            <select value={v.b} onChange={(e) => set(i, { b: e.target.value })} disabled={!v.on || v.type === "abs"}>
              {tickers.map((tk) => (
                <option key={tk}>{tk}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>{v.type === "abs" ? t("年化報酬 Q（%）") : t("高出 Q（%）")}</span>
            <input className="text-input num" type="number" inputMode="decimal" step="0.1" value={v.q} disabled={!v.on} onChange={(e) => set(i, { q: num(e.target.value, v.q) })} />
          </label>
          <label className="field">
            <span>{t("信心水準（%）")}</span>
            <input className="text-input num" type="number" inputMode="numeric" min="1" max="100" step="1" value={v.c} disabled={!v.on} onChange={(e) => set(i, { c: Math.min(100, Math.max(1, num(e.target.value, v.c))) })} />
          </label>
          {v.on && v.type === "rel" && v.a === v.b && <p className="warn-text small alloc-view-warn">{t("A 和 B 相同，這個觀點會被略過。")}</p>}
        </div>
      ))}
    </section>
  );
}
