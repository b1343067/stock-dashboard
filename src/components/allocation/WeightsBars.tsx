// 市值／MVO／BL 三種權重的比較：每一檔資產一列、三條細長條（圖例＋數值文字，不只靠顏色）
// 顏色固定：市值 = --s1、MVO = --s2、BL = --s3（和效率前緣圖一致）

import { t } from "../../lib/i18n";

export interface WeightSeries {
  label: string;
  color: string;
  w: number[];
}

export default function WeightsBars({ tickers, series }: { tickers: string[]; series: WeightSeries[] }) {
  const max = Math.max(0.05, ...series.flatMap((s) => s.w));
  return (
    <div className="wbars">
      <div className="wbars-legend small" aria-hidden="true">
        {series.map((s) => (
          <span key={s.label}>
            <i className="swatch" style={{ background: s.color }} /> {s.label}
          </span>
        ))}
      </div>
      <table className="wbars-table">
        <caption className="sr-only">{t("各資產的權重比較")}</caption>
        <thead className="sr-only">
          <tr>
            <th>{t("資產")}</th>
            <th>{t("權重")}</th>
          </tr>
        </thead>
        <tbody>
          {tickers.map((tk, i) => (
            <tr key={tk}>
              <th scope="row" className="wbars-sym">
                {tk}
              </th>
              <td className="wbars-bars">
                {series.map((s) => (
                  <div key={s.label} className="wbars-row" title={`${tk} · ${s.label}：${(s.w[i] * 100).toFixed(1)}%`}>
                    <span className="sr-only">{s.label}</span>
                    <span className="wbars-bar" style={{ width: `${(s.w[i] / max) * 100}%`, background: s.color }} />
                    <span className="wbars-val num">{s.w[i] >= 0.0005 ? `${(s.w[i] * 100).toFixed(1)}%` : "—"}</span>
                  </div>
                ))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
