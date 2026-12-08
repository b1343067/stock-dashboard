import { describe, expect, it } from "vitest";
import { breaches, periodReturn, runStress, SCENARIOS, twoFactorBeta, type Scenario } from "./stressTest";
import { EN } from "./i18n-en";

// 假資料：連續的平日日期、VOO 與 TLT 隨機漫步（固定種子）；X 的日報酬 = 2×VOO − 0.5×TLT（β 已知）
function make(n = 900) {
  let seed = 3;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.02;
  const dates: string[] = [];
  for (let d = new Date("2023-01-02T00:00:00Z"); dates.length < n; d = new Date(d.getTime() + 86_400_000)) if (d.getUTCDay() % 6 !== 0) dates.push(d.toISOString().slice(0, 10));
  const v = [100];
  const t = [100];
  const x = [100];
  for (let i = 1; i < n; i++) {
    const re = rnd();
    const rb = rnd();
    v.push(v[i - 1] * (1 + re));
    t.push(t[i - 1] * (1 + rb));
    x.push(x[i - 1] * (1 + 2 * re - 0.5 * rb));
  }
  return { dates, v, t, x };
}

describe("壓力測試", () => {
  const { dates, v, t, x } = make();
  const series = [
    { symbol: "VOO", time: dates, close: v },
    { symbol: "TLT", time: dates, close: t },
    { symbol: "X", time: dates, close: x },
    // 晚上市的 Y：只有後半段資料，和 VOO 一樣
    { symbol: "Y", time: dates.slice(500), close: v.slice(500) },
    { symbol: "BANK", time: dates, close: v },
    { symbol: "TW", time: dates, close: v },
  ];
  const info = { VOO: { currency: "USD" }, TLT: { currency: "USD" }, X: { currency: "USD" }, Y: { currency: "USD" }, BANK: { currency: "USD", category: "金融" }, TW: { currency: "TWD" } };

  it("兩因子 β 迴歸找回已知的係數", () => {
    const re = v.slice(1).map((p, i) => p / v[i] - 1);
    const rb = t.slice(1).map((p, i) => p / t[i] - 1);
    const rx = x.slice(1).map((p, i) => p / x[i] - 1);
    const b = twoFactorBeta(rx, re, rb);
    expect(b.equity).toBeCloseTo(2, 9);
    expect(b.bond).toBeCloseTo(-0.5, 9);
  });

  it("假設情境：X 在股市 −30%、長債 +5% 時 = 2×(−30%) − 0.5×5%；類別衝擊直接套用；台幣升值只影響美元資產", () => {
    const r = runStress({ series, info, portfolios: { x: { X: 1 }, bank: { BANK: 1 }, tw: { TW: 1 }, usd: { VOO: 1 } } })!;
    const row = (id: string) => r.rows.find((y) => y.scenario.id === id)!;
    // β 用週報酬估計（日報酬是精確線性，週報酬有一點複利誤差）
    expect(row("equity-30").result.x).toBeCloseTo(-0.625, 1);
    expect(row("bank-crypto").result.bank).toBeCloseTo(-0.25, 12);
    expect(row("twd-up-10").result.tw).toBeCloseTo(0, 12);
    expect(row("twd-up-10").result.usd).toBeCloseTo(1 / 1.1 - 1, 12);
  });

  it("歷史情境：用實際價格重播；那時還沒有資料的用 β 代估並標示", () => {
    const sc: Scenario = { id: "h", name: "測試", kind: "historical", from: dates[600], to: dates[650], note: "" };
    const early: Scenario = { ...sc, id: "e", from: dates[100], to: dates[150] };
    const r = runStress({ series, info, portfolios: { mix: { VOO: 0.5, Y: 0.5 } }, scenarios: [sc, early] })!;
    const vr = v[650] / v[600] - 1;
    expect(r.rows[0].result.mix).toBeCloseTo(vr, 12);
    expect(r.rows[0].estimated).toEqual([]);
    expect(r.rows[1].estimated).toEqual(["Y"]);
    expect(periodReturn(series[3], dates[100], dates[150])).toBeNull();
  });

  it("虧損超過風險承受度的情境才列出；沒有 VOO／TLT → null", () => {
    const r = runStress({ series, info, portfolios: { x: { X: 1 } } })!;
    const b = breaches(r, "x", "保守型");
    expect(b.map((y) => y.name)).toContain("股市重挫 30%");
    expect(breaches(r, "x", null)).toEqual([]);
    expect(runStress({ series: series.slice(2), info, portfolios: { x: { X: 1 } } })).toBeNull();
  });

  it("情境名稱與說明都有英文", () => {
    for (const s of SCENARIOS) {
      expect(EN[s.name], s.name).toBeTruthy();
      expect(EN[s.note], s.note).toBeTruthy();
    }
  });
});
