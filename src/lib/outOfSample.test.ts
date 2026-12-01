import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buyHoldReturns, outOfSample, perfMetrics } from "./outOfSample";
import { DEFAULT_VIEWS, MARKET_CAP } from "./robo";

interface Ref {
  tickers: string[];
  rf: number;
  dates: string[];
  closes: Record<string, number[]>;
  perf: { split: number; cases: { w: number[]; m: Record<string, number> }[] };
}
const ref = JSON.parse(readFileSync("src/lib/__fixtures__/robo-reference.json", "utf8")) as Ref;

describe("績效指標和原本 Python 的 perf_metrics 一致", () => {
  const closes = ref.tickers.map((t) => ref.closes[t].slice(ref.perf.split));
  const dates = ref.dates.slice(ref.perf.split + 1);
  ref.perf.cases.forEach((c, i) => {
    it(`第 ${i + 1} 組權重`, () => {
      const m = perfMetrics(dates, buyHoldReturns(closes, c.w), ref.rf);
      for (const k of ["cum", "ann", "vol", "sharpe", "sortino", "mdd", "worstYear"] as const) {
        const py = c.m[k === "worstYear" ? "worst_year" : k];
        expect(m[k], k).toBeCloseTo(py, 9);
      }
      expect(m.worstYearLabel).toBe(c.m.worstYearLabel);
    });
  });
});

describe("樣本外驗證", () => {
  const series = ref.tickers.map((t) => ({ symbol: t, time: ref.dates, close: ref.closes[t] }));
  const r = outOfSample({ series, caps: MARKET_CAP, views: DEFAULT_VIEWS, lambda: 5, rf: ref.rf, days: 500 })!;
  it("訓練期在測試期之前，測試期從訓練期最後一天買進", () => {
    expect(r.trainTo).toBe(r.testFrom);
    expect(r.trainFrom < r.trainTo && r.testFrom < r.testTo).toBe(true);
    expect(r.rows.map((x) => x.key)).toEqual(["bl", "mvo", "market", "equal"]);
  });
  it("沒有偷看：改掉測試期的價格，訓練期算出的權重完全不變", () => {
    const split = Math.floor(ref.dates.length * 0.6);
    const tampered = series.map((s) => ({ ...s, close: s.close.map((v, i) => (i >= split ? v * (1 + 0.01 * Math.sin(i)) : v)) }));
    const r2 = outOfSample({ series: tampered, caps: MARKET_CAP, views: DEFAULT_VIEWS, lambda: 5, rf: ref.rf, days: 500 })!;
    r.rows.forEach((row, i) => expect(r2.rows[i].weights).toEqual(row.weights));
    expect(r2.rows[0].outSample.cum).not.toBeCloseTo(r.rows[0].outSample.cum, 6);
  });
  it("資料太短 → null", () => {
    expect(outOfSample({ series: series.map((s) => ({ ...s, time: s.time.slice(0, 150), close: s.close.slice(0, 150) })), caps: MARKET_CAP, views: [], lambda: 5, rf: 0.02, days: 500 })).toBeNull();
  });
});
