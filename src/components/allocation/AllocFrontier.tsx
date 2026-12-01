// 效率前緣比較（SVG）：MVO（歷史報酬）與 Black–Litterman（後驗報酬）兩條前緣，
// 星號是依風險屬性算出的最適組合，圓點是市值組合。橫軸波動、縱軸預期報酬（已加回無風險利率）。
// 顏色固定：市值 = --s1、MVO = --s2、BL = --s3；有圖例、點旁邊有直接標籤，滑鼠移上去顯示數字。

import { useMemo, useState } from "react";
import { t } from "../../lib/i18n";

export interface FrontierPoint {
  vol: number;
  ret: number;
}

interface Props {
  mvo: FrontierPoint[];
  bl: FrontierPoint[];
  points: { label: string; color: string; p: FrontierPoint; star?: boolean }[];
}

const W = 720;
const H = 360;
const PAD = { l: 66, r: 24, t: 18, b: 44 };

function ticks(min: number, max: number, count = 5): number[] {
  const step0 = (max - min || 1) / count;
  const mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= step0) ?? step0;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-12; v += step) out.push(v);
  return out;
}

export default function AllocFrontier({ mvo, bl, points }: Props) {
  const [hover, setHover] = useState<string | null>(null);
  const sc = useMemo(() => {
    const all = [...mvo, ...bl, ...points.map((p) => p.p)];
    const v0 = Math.min(...all.map((p) => p.vol));
    const v1 = Math.max(...all.map((p) => p.vol));
    const r0 = Math.min(...all.map((p) => p.ret));
    const r1 = Math.max(...all.map((p) => p.ret));
    const vp = (v1 - v0) * 0.08 || 0.01;
    const rp = (r1 - r0) * 0.12 || 0.01;
    const x0 = v0 - vp, x1 = v1 + vp, y0 = r0 - rp, y1 = r1 + rp;
    return {
      x: (v: number) => PAD.l + ((v - x0) / (x1 - x0)) * (W - PAD.l - PAD.r),
      y: (r: number) => H - PAD.b - ((r - y0) / (y1 - y0)) * (H - PAD.t - PAD.b),
      xt: ticks(x0, x1),
      yt: ticks(y0, y1),
    };
  }, [mvo, bl, points]);
  const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
  const path = (pts: FrontierPoint[]) => pts.map((p, i) => `${i ? "L" : "M"}${sc.x(p.vol).toFixed(1)},${sc.y(p.ret).toFixed(1)}`).join(" ");
  const star = (cx: number, cy: number, r: number) =>
    Array.from({ length: 10 }, (_, i) => {
      const a = (Math.PI / 5) * i - Math.PI / 2;
      const rr = i % 2 ? r * 0.45 : r;
      return `${(cx + rr * Math.cos(a)).toFixed(1)},${(cy + rr * Math.sin(a)).toFixed(1)}`;
    }).join(" ");
  const shown = points.find((p) => p.label === hover);
  // 標籤位置：依序試「左上、右下、右上、左下」，選第一個不會和前面標籤重疊的（點常常很靠近）
  const placed: { x0: number; x1: number; y0: number; y1: number }[] = [];
  const labelPos = points.map((pt) => {
    const cx = sc.x(pt.p.vol);
    const cy = sc.y(pt.p.ret);
    const w = [...pt.label].length * 13 + 4;
    const tries = [
      { dx: -12, dy: -10, anchor: "end" },
      { dx: 12, dy: 18, anchor: "start" },
      { dx: 12, dy: -10, anchor: "start" },
      { dx: -12, dy: 18, anchor: "end" },
    ] as const;
    const box = (o: (typeof tries)[number]) => {
      const x = cx + o.dx;
      return { x0: o.anchor === "end" ? x - w : x, x1: o.anchor === "end" ? x : x + w, y0: cy + o.dy - 13, y1: cy + o.dy + 3 };
    };
    const hit = (b: ReturnType<typeof box>) => placed.some((q) => b.x0 < q.x1 && b.x1 > q.x0 && b.y0 < q.y1 && b.y1 > q.y0);
    const pick = tries.find((o) => !hit(box(o))) ?? tries[0];
    placed.push(box(pick));
    return { x: cx + pick.dx, y: cy + pick.dy, anchor: pick.anchor };
  });

  return (
    <div className="frontier alloc-frontier">
      <svg viewBox={`0 0 ${W} ${H}`} className="frontier-svg" role="img" aria-label={t("效率前緣比較：MVO 與 Black–Litterman")}>
        {sc.yt.map((v) => (
          <g key={`y${v}`}>
            <line x1={PAD.l} x2={W - PAD.r} y1={sc.y(v)} y2={sc.y(v)} className="fr-grid" />
            <text x={PAD.l - 8} y={sc.y(v) + 4} textAnchor="end" className="fr-tick">
              {pct(v)}
            </text>
          </g>
        ))}
        {sc.xt.map((v) => (
          <text key={`x${v}`} x={sc.x(v)} y={H - PAD.b + 18} textAnchor="middle" className="fr-tick">
            {pct(v)}
          </text>
        ))}
        <text x={(PAD.l + W - PAD.r) / 2} y={H - 6} textAnchor="middle" className="fr-axis">
          {t("年化波動（風險）→")}
        </text>
        <text x={12} y={(PAD.t + H - PAD.b) / 2} textAnchor="middle" className="fr-axis" transform={`rotate(-90 12 ${(PAD.t + H - PAD.b) / 2})`}>
          {t("年化預期報酬 →")}
        </text>
        <path d={path(mvo)} fill="none" stroke="var(--s2)" strokeWidth={2} />
        <path d={path(bl)} fill="none" stroke="var(--s3)" strokeWidth={2} />
        {points.map((pt, i) => {
          const cx = sc.x(pt.p.vol);
          const cy = sc.y(pt.p.ret);
          return (
            <g
              key={pt.label}
              tabIndex={0}
              onMouseEnter={() => setHover(pt.label)}
              onMouseLeave={() => setHover(null)}
              onFocus={() => setHover(pt.label)}
              onBlur={() => setHover(null)}
              aria-label={t("{0}：預期報酬 {1}、波動 {2}", [pt.label, pct(pt.p.ret), pct(pt.p.vol)])}
            >
              <circle cx={cx} cy={cy} r={14} fill="transparent" />
              {pt.star ? (
                <polygon points={star(cx, cy, 9)} fill={pt.color} stroke="var(--surface)" strokeWidth={2} />
              ) : (
                <circle cx={cx} cy={cy} r={6} fill={pt.color} stroke="var(--surface)" strokeWidth={2} />
              )}
              <text x={labelPos[i].x} y={labelPos[i].y} textAnchor={labelPos[i].anchor} className="fr-label">
                {pt.label}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="fr-legend small">
        <span>
          <i className="swatch" style={{ background: "var(--s2)" }} /> {t("MVO 效率前緣（歷史報酬）")}
        </span>
        <span>
          <i className="swatch" style={{ background: "var(--s3)" }} /> {t("BL 效率前緣（後驗報酬）")}
        </span>
        <span>{t("★ = 依您的風險屬性算出的最適組合")}</span>
        {shown && <span className="fr-hover num">{t("{0}：報酬 {1}・波動 {2}", [shown.label, pct(shown.p.ret), pct(shown.p.vol)])}</span>}
      </div>
    </div>
  );
}
