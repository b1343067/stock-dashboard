// 定期定額回測的市值走勢（SVG）：每一檔一條市值線（--s1、--s2）＋累計投入的本金（虛線）。
// 台股和美股的交易日不同，所以 X 軸用「日期」而不是第幾筆；滑鼠移動顯示那一天的數字（十字線）。
// 最多 2 檔：線尾直接標名稱（不只靠顏色），下面再有圖例。

import { useEffect, useMemo, useState } from "react";
import { t } from "../../lib/i18n";
import type { DcaPoint } from "../../lib/dca";
import { fmtTwdShort } from "../allocation/GoalChart";

export interface DcaLine {
  symbol: string;
  color: string;
  series: DcaPoint[];
}

// 手機上 SVG 會整張縮小，720 寬的圖字會小到看不清楚 → 窄螢幕改用比較小的畫布（字相對變大）
const WIDE = { W: 720, H: 320, PAD: { l: 64, r: 70, t: 16, b: 34 } };
const NARROW = { W: 400, H: 280, PAD: { l: 48, r: 62, t: 12, b: 30 } };

function useNarrow(): boolean {
  const query = "(max-width: 480px)";
  const [narrow, setNarrow] = useState(() => typeof window !== "undefined" && !!window.matchMedia?.(query).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(query);
    if (!mq) return;
    const on = () => setNarrow(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return narrow;
}

const day = (s: string) => Date.parse(`${s}T00:00:00Z`);

/** 找 date 當天或之前最近的一筆（二分搜尋） */
function at(series: DcaPoint[], ts: number): DcaPoint | null {
  if (!series.length || ts < day(series[0].time)) return null;
  let lo = 0;
  let hi = series.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (day(series[mid].time) <= ts) lo = mid;
    else hi = mid - 1;
  }
  return series[lo];
}

export default function DcaChart({ lines }: { lines: DcaLine[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const { W, H, PAD } = useNarrow() ? NARROW : WIDE;
  const sc = useMemo(() => {
    const all = lines.flatMap((l) => l.series);
    const t0 = Math.min(...lines.map((l) => day(l.series[0].time)));
    const t1 = Math.max(...lines.map((l) => day(l.series[l.series.length - 1].time)));
    const max = Math.max(...all.map((p) => Math.max(p.value, p.invested))) * 1.05;
    const step0 = max / 5;
    const mag = 10 ** Math.floor(Math.log10(step0));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= step0) ?? step0;
    const yt: number[] = [];
    for (let v = 0; v <= max; v += step) yt.push(v);
    const y0 = new Date(t0).getUTCFullYear();
    const y1 = new Date(t1).getUTCFullYear();
    // 年份刻度太多時（手機）隔年標
    const every = y1 - y0 > (W < 500 ? 4 : 6) ? 2 : 1;
    const xt: number[] = [];
    for (let y = y0 + 1; y <= y1; y += every) xt.push(Date.UTC(y, 0, 1));
    return {
      t0,
      t1,
      x: (ts: number) => PAD.l + ((ts - t0) / Math.max(1, t1 - t0)) * (W - PAD.l - PAD.r),
      y: (v: number) => H - PAD.b - (v / max) * (H - PAD.t - PAD.b),
      yt,
      xt,
    };
  }, [lines, W, H, PAD]);

  // 每週取一點畫線就夠細了（10 年約 520 點），檔案比較小、手機畫得快
  const path = (pts: DcaPoint[], key: "value" | "invested") =>
    pts
      .filter((_, i) => i % 5 === 0 || i === pts.length - 1)
      .map((p, i) => `${i ? "L" : "M"}${sc.x(day(p.time)).toFixed(1)},${sc.y(p[key]).toFixed(1)}`)
      .join(" ");

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * W;
    const ts = sc.t0 + ((x - PAD.l) / (W - PAD.l - PAD.r)) * (sc.t1 - sc.t0);
    setHover(ts >= sc.t0 && ts <= sc.t1 ? ts : null);
  };

  const base = lines[0].series;
  const hoverPts = hover === null ? [] : lines.map((l) => ({ l, p: at(l.series, hover) }));
  const hoverInvested = hover === null ? null : at(base, hover);

  return (
    <div className="frontier dca-chart">
      <svg viewBox={`0 0 ${W} ${H}`} className="frontier-svg" role="img" aria-label={t("定期定額的市值走勢與累計投入")} onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
        {sc.yt.map((v) => (
          <g key={v}>
            <line x1={PAD.l} x2={W - PAD.r} y1={sc.y(v)} y2={sc.y(v)} className="fr-grid" />
            <text x={PAD.l - 8} y={sc.y(v) + 4} textAnchor="end" className="fr-tick">
              {fmtTwdShort(v)}
            </text>
          </g>
        ))}
        {sc.xt.map((ts) => (
          <text key={ts} x={sc.x(ts)} y={H - PAD.b + 18} textAnchor="middle" className="fr-tick">
            {new Date(ts).getUTCFullYear()}
          </text>
        ))}
        <path d={path(base, "invested")} fill="none" stroke="var(--text-3)" strokeWidth={1.5} strokeDasharray="5 4" />
        {lines.map((l) => (
          <path key={l.symbol} d={path(l.series, "value")} fill="none" stroke={l.color} strokeWidth={2} strokeLinejoin="round" />
        ))}
        {/* 線尾直接標名稱：兩條線很靠近時錯開一點，避免重疊 */}
        {lines.map((l, i) => {
          const last = l.series[l.series.length - 1];
          let y = sc.y(last.value);
          if (i === 1) {
            const other = sc.y(lines[0].series[lines[0].series.length - 1].value);
            if (Math.abs(other - y) < 14) y = other + (y >= other ? 14 : -14);
          }
          return (
            <text key={l.symbol} x={sc.x(day(last.time)) + 6} y={y + 4} className="fr-label">
              {l.symbol}
            </text>
          );
        })}
        {hover !== null && (
          <g>
            <line x1={sc.x(hover)} x2={sc.x(hover)} y1={PAD.t} y2={H - PAD.b} stroke="var(--text-3)" strokeWidth={1} />
            {hoverPts.map(({ l, p }) =>
              p ? <circle key={l.symbol} cx={sc.x(day(p.time))} cy={sc.y(p.value)} r={4} fill={l.color} stroke="var(--surface)" strokeWidth={2} /> : null,
            )}
          </g>
        )}
      </svg>
      <div className="fr-legend small">
        {lines.map((l) => (
          <span key={l.symbol}>
            <i className="swatch" style={{ background: l.color }} /> {t("{0} 市值", [l.symbol])}
          </span>
        ))}
        <span>{t("虛線 = 累計投入")}</span>
        {hover !== null && hoverInvested && (
          <span className="fr-hover num">
            {hoverInvested.time}：
            {hoverPts
              .filter((x) => x.p)
              .map(({ l, p }) => `${l.symbol} ${fmtTwdShort(p!.value)}`)
              .join("・")}
            {t("・投入 {0}", [fmtTwdShort(hoverInvested.invested)])}
          </span>
        )}
      </div>
    </div>
  );
}
