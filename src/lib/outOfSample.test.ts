import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buyHoldReturns, oosVerdict, outOfSample, perfMetrics } from "./outOfSample";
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
  it("測試期累積報酬：從 0 開始、日期和數值一樣長、最後一天等於樣本外累積報酬", () => {
    for (const row of r.rows) {
      expect(row.testCum[0]).toBe(0);
      expect(row.testCum).toHaveLength(r.testTime.length);
      expect(row.testCum[row.testCum.length - 1] / 100).toBeCloseTo(row.outSample.cum, 9);
    }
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

describe("oosVerdict：把表格變成一句結論", () => {
  const perf = (ann: number, sharpe: number | null) => ({ cum: 0, ann, vol: 0.1, sharpe, sortino: null, mdd: 0, worstYear: 0, worstYearLabel: 0 });
  const make = (s: Record<"bl" | "mvo" | "market" | "equal", [number, number, number | null]>) => ({
    tickers: ["A", "B"],
    trainFrom: "2020-01-01",
    trainTo: "2022-01-01",
    testFrom: "2022-01-01",
    testTo: "2023-01-01",
    testTime: [],
    rows: (["bl", "mvo", "market", "equal"] as const).map((key) => ({ key, weights: [0.5, 0.5], testCum: [], inSample: perf(s[key][0], 1), outSample: perf(s[key][1], s[key][2]) })),
  });

  it("BL 明顯比等權重好 → 建議 BL", () => {
    const v = oosVerdict(make({ bl: [0.1, 0.1, 1.2], mvo: [0.1, 0.08, 0.6], market: [0.1, 0.1, 2], equal: [0.1, 0.08, 0.8] }));
    expect(v.pick).toBe("bl");
    expect(v.params).toEqual(["Black–Litterman", "1.20", "0.80"]);
  });

  it("只比等權重好 0.1 以內 → 建議等權重", () => {
    expect(oosVerdict(make({ bl: [0.1, 0.1, 0.85], mvo: [0.1, 0.1, 0.5], market: [0.1, 0.1, 0.5], equal: [0.1, 0.1, 0.8] })).pick).toBe("equal");
  });

  it("等權重本來就最好 → 建議等權重；市值權重再好也不列入（前視偏誤）", () => {
    const v = oosVerdict(make({ bl: [0.1, 0.1, 0.5], mvo: [0.1, 0.1, 0.4], market: [0.1, 0.1, 3], equal: [0.1, 0.1, 0.9] }));
    expect(v.pick).toBe("equal");
    expect(v.text).toContain("等權重 1/N 表現最好");
  });

  it("點名樣本內 → 樣本外掉最多的方法（超過 5 個百分點才算）", () => {
    const v = oosVerdict(make({ bl: [0.15, 0.1, 1], mvo: [0.4, 0.02, 0.1], market: [0.1, 0.09, 1], equal: [0.1, 0.12, 1] }));
    expect(v.drop).toEqual({ key: "mvo", from: 0.4, to: 0.02 });
    expect(oosVerdict(make({ bl: [0.1, 0.08, 1], mvo: [0.1, 0.08, 1], market: [0.1, 0.08, 1], equal: [0.1, 0.08, 1] })).drop).toBeNull();
  });

  it("夏普值算不出來（null）不會被選中", () => {
    expect(oosVerdict(make({ bl: [0.1, 0.1, null], mvo: [0.1, 0.1, null], market: [0.1, 0.1, null], equal: [0.1, 0.1, 0.3] })).pick).toBe("equal");
  });
});
