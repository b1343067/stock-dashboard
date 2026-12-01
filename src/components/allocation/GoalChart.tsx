// 目標試算的資產路徑圖（SVG）：第 10～90 百分位的範圍（淺色帶）＋中位數（實線）＋累積本金（虛線）＋目標（水平線）
// 只有一個主要數列（中位數），範圍帶與本金是輔助；有圖例、滑鼠移動顯示該月的數字（十字線）。

import { useMemo, useState } from "react";
import { getLang, t } from "../../lib/i18n";

interface Props {
  p10: number[];
  p50: number[];
  p90: number[];
  principal: number[];
  target: number;
}

const W = 720;
const H = 320;
const PAD = { l: 70, r: 20, t: 16, b: 40 };

/** 台幣金額的短寫法：中文用萬、億；英文用 K、M（和市值單位的做法一樣） */
export function fmtTwdShort(v: number): string {
  if (getLang() === "en") return v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `${Math.round(v / 1e3).toLocaleString("en-US")}K` : String(Math.round(v));
  return v >= 1e8 ? `${(v / 1e8).toFixed(1)}億` : v >= 1e4 ? `${Math.round(v / 1e4).toLocaleString()}萬` : Math.round(v).toLocaleString();
}
const fmt = fmtTwdShort;

export default function GoalChart({ p10, p50, p90, principal, target }: Props) {
  const [hover, setHover] = useState<number | null>(null);
  const M = p50.length - 1;
  const sc = useMemo(() => {
    const max = Math.max(target, ...p90) * 1.05;
    const step0 = max / 5;
    const mag = 10 ** Math.floor(Math.log10(step0));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= step0) ?? step0;
    const yt: number[] = [];
    for (let v = 0; v <= max; v += step) yt.push(v);
    return {
      x: (k: number) => PAD.l + (k / M) * (W - PAD.l - PAD.r),
      y: (v: number) => H - PAD.b - (v / max) * (H - PAD.t - PAD.b),
      yt,
    };
  }, [p90, target, M]);
  const line = (vs: number[]) => vs.map((v, k) => `${k ? "L" : "M"}${sc.x(k).toFixed(1)},${sc.y(v).toFixed(1)}`).join(" ");
  const band = `${line(p90)} ${p10
    .map((v, k) => [k, v] as const)
    .reverse()
    .map(([k, v]) => `L${sc.x(k).toFixed(1)},${sc.y(v).toFixed(1)}`)
    .join(" ")} Z`;
  const years = Math.ceil(M / 12);
  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * W;
    const k = Math.round(((x - PAD.l) / (W - PAD.l - PAD.r)) * M);
    setHover(k >= 0 && k <= M ? k : null);
  };

  return (
    <div className="frontier alloc-frontier">
      <svg viewBox={`0 0 ${W} ${H}`} className="frontier-svg" role="img" aria-label={t("資產路徑：第 10、50、90 百分位與累積本金")} onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
        {sc.yt.map((v) => (
          <g key={v}>
            <line x1={PAD.l} x2={W - PAD.r} y1={sc.y(v)} y2={sc.y(v)} className="fr-grid" />
            <text x={PAD.l - 8} y={sc.y(v) + 4} textAnchor="end" className="fr-tick">
              {fmt(v)}
            </text>
          </g>
        ))}
        {Array.from({ length: years + 1 }, (_, y) => (
          <text key={y} x={sc.x(Math.min(y * 12, M))} y={H - PAD.b + 18} textAnchor="middle" className="fr-tick">
            {t("{0} 年", [y])}
          </text>
        ))}
        <path d={band} fill="var(--s1)" opacity={0.14} />
        <path d={line(principal)} fill="none" stroke="var(--text-3)" strokeWidth={1.5} strokeDasharray="5 4" />
        <line x1={PAD.l} x2={W - PAD.r} y1={sc.y(target)} y2={sc.y(target)} stroke="var(--text-2)" strokeWidth={1.5} strokeDasharray="2 3" />
        <text x={W - PAD.r} y={sc.y(target) - 6} textAnchor="end" className="fr-label">
          {t("目標 {0}", [fmt(target)])}
        </text>
        <path d={line(p50)} fill="none" stroke="var(--s1)" strokeWidth={2} />
        {hover !== null && (
          <g>
            <line x1={sc.x(hover)} x2={sc.x(hover)} y1={PAD.t} y2={H - PAD.b} stroke="var(--text-3)" strokeWidth={1} />
            <circle cx={sc.x(hover)} cy={sc.y(p50[hover])} r={4} fill="var(--s1)" stroke="var(--surface)" strokeWidth={2} />
          </g>
        )}
      </svg>
      <div className="fr-legend small">
        <span>
          <i className="swatch" style={{ background: "var(--s1)" }} /> {t("中位數")}
        </span>
        <span>
          <i className="swatch" style={{ background: "var(--s1)", opacity: 0.3 }} /> {t("第 10～90 百分位")}
        </span>
        <span>{t("虛線 = 累積投入的本金")}</span>
        {hover !== null && (
          <span className="fr-hover num">
            {t("第 {0} 個月：中位數 {1}（{2} ～ {3}）・本金 {4}", [hover, fmt(p50[hover]), fmt(p10[hover]), fmt(p90[hover]), fmt(principal[hover])])}
          </span>
        )}
      </div>
    </div>
  );
}
