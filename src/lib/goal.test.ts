// 目標試算：和原本 Python 版（monte_carlo_goal）比對
// 亂數產生器不同，所以比的是「達成機率」「所需月投入」「中位數終值」這些統計量；
// 波動 = 0 時沒有隨機性，可以和 Python 結果精確比對。
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { assumptions, monteCarloGoal, normals, percentile, rng, fxStats } from "./goal";

interface McRef {
  prob: number;
  req: Record<string, number>;
  p50Final: number;
  p10Final: number;
  p90Final: number;
}
const ref = JSON.parse(readFileSync("src/lib/__fixtures__/robo-reference.json", "utf8")) as {
  monteCarlo: {
    args: { initial_twd: number; monthly_twd: number; target_twd: number; years: number; fee_twd_per_month: number; fx_cost: number };
    mu: number;
    sigma: number;
    result: McRef;
    zeroVol: McRef;
    mid: { args: { initial_twd: number; monthly_twd: number; target_twd: number; years: number; fee_twd_per_month: number; fx_cost: number }; mu: number; sigma: number; result: McRef };
  };
};
const toInput = (a: typeof ref.monteCarlo.args, mu: number, sigma: number) => ({
  initial: a.initial_twd,
  monthly: a.monthly_twd,
  target: a.target_twd,
  years: a.years,
  mu,
  sigma,
  feePerMonth: a.fee_twd_per_month,
  fxCost: a.fx_cost,
});
const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b);

describe("小工具", () => {
  it("亂數：固定種子 → 固定結果；常態分配的平均≈0、標準差≈1", () => {
    const a = rng(7);
    const b = rng(7);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
    const z = normals(rng(1));
    const xs = Array.from({ length: 50000 }, z);
    const m = xs.reduce((s, x) => s + x, 0) / xs.length;
    const v = xs.reduce((s, x) => s + (x - m) ** 2, 0) / xs.length;
    expect(Math.abs(m)).toBeLessThan(0.02);
    expect(Math.abs(Math.sqrt(v) - 1)).toBeLessThan(0.02);
  });
  it("百分位數和 numpy 一樣（線性內插）", () => {
    expect(percentile([1, 2, 3, 4], 50)).toBe(2.5);
    expect(percentile([10, 20, 30, 40, 50], 90)).toBe(46);
    expect(percentile([5], 10)).toBe(5);
  });
});

describe("和 Python 版比對", () => {
  it("波動 = 0：終值與所需月投入和 Python 完全一樣（誤差 < 1e-9）", () => {
    const r = monteCarloGoal(toInput(ref.monteCarlo.args, 0.06, 0));
    const z = ref.monteCarlo.zeroVol;
    expect(r.prob).toBe(z.prob);
    expect(rel(r.p50[r.months], z.p50Final)).toBeLessThan(1e-9);
    for (const p of ["50", "75", "90"] as const) expect(rel(r.required[p], z.req[p])).toBeLessThan(1e-9);
  });
  it("一般情況（約 7 成達成）：達成機率差 < 2 個百分點、所需月投入與終值百分位差 < 3%", () => {
    const m = ref.monteCarlo.mid;
    const r = monteCarloGoal(toInput(m.args, m.mu, m.sigma));
    expect(Math.abs(r.prob - m.result.prob)).toBeLessThan(0.02);
    for (const p of ["50", "75", "90"] as const) expect(rel(r.required[p], m.result.req[p])).toBeLessThan(0.03);
    expect(rel(r.p50[r.months], m.result.p50Final)).toBeLessThan(0.03);
    expect(rel(r.p10[r.months], m.result.p10Final)).toBeLessThan(0.03);
    expect(rel(r.p90[r.months], m.result.p90Final)).toBeLessThan(0.03);
  });
  it("目標太高（Python 也是 0%）：機率 0、所需月投入接近", () => {
    const r = monteCarloGoal(toInput(ref.monteCarlo.args, ref.monteCarlo.mu, ref.monteCarlo.sigma));
    expect(r.prob).toBe(ref.monteCarlo.result.prob);
    expect(rel(r.required[50], ref.monteCarlo.result.req["50"])).toBeLessThan(0.03);
  });
});

describe("其他", () => {
  const base = { initial: 500000, monthly: 20000, target: 1900000, years: 5, mu: 0.08, sigma: 0.15, feePerMonth: 100, fxCost: 0.001 };
  it("百分位路徑：p10 ≤ p50 ≤ p90；本金線正確；同樣輸入結果一樣", () => {
    const r = monteCarloGoal(base);
    expect(r.p10).toHaveLength(61);
    r.p10.forEach((v, i) => {
      expect(v).toBeLessThanOrEqual(r.p50[i] + 1e-9);
      expect(r.p50[i]).toBeLessThanOrEqual(r.p90[i] + 1e-9);
    });
    expect(r.principal[60]).toBe(500000 + 20000 * 60);
    expect(monteCarloGoal(base).prob).toBe(r.prob);
  });
  it("投入越多、目標越低 → 機率越高；所需月投入 50% ≤ 75% ≤ 90%", () => {
    const r = monteCarloGoal(base);
    expect(monteCarloGoal({ ...base, monthly: 40000 }).prob).toBeGreaterThan(r.prob);
    expect(monteCarloGoal({ ...base, target: 1000000 }).prob).toBeGreaterThan(r.prob);
    expect(r.required[50]).toBeLessThanOrEqual(r.required[75]);
    expect(r.required[75]).toBeLessThanOrEqual(r.required[90]);
  });
  it("三種報酬假設：均衡＝wᵀΠ＋rf、歷史＝wᵀμ", () => {
    const est = { annRet: [0.1, 0.05], annCov: [[0.04, 0], [0, 0.01]], pi: [0.06, 0.02], muBl: [0.07, 0.02], covBl: [[0.05, 0], [0, 0.01]] };
    const a = assumptions([0.5, 0.5], est, 0.02);
    expect(a.equilibrium.mu).toBeCloseTo(0.06, 12);
    expect(a.historical.mu).toBeCloseTo(0.075, 12);
    expect(a.bl.mu).toBeCloseTo(0.065, 12);
    expect(a.historical.sigma).toBeCloseTo(Math.sqrt(0.0125), 12);
  });
});

describe("匯率與通膨", () => {
  const base = { initial: 500000, monthly: 20000, target: 1900000, years: 5, mu: 0.08, sigma: 0.15, feePerMonth: 95, fxCost: 0.001 };
  it("都關掉 → 和原本完全一樣（亂數序列不變）", () => {
    const a = monteCarloGoal(base);
    const b = monteCarloGoal({ ...base, fxMu: 0, fxSigma: 0, fxRho: 0.3, inflation: 0 });
    expect(b.prob).toBe(a.prob);
    expect(b.p50).toEqual(a.p50);
    expect(b.required).toEqual(a.required);
  });
  it("加上匯率波動 → 結果更分散（10～90 百分位變寬）", () => {
    const a = monteCarloGoal(base);
    const b = monteCarloGoal({ ...base, fxSigma: 0.06 });
    expect(b.p90[60] - b.p10[60]).toBeGreaterThan(a.p90[60] - a.p10[60]);
  });
  it("台幣升值（美元每年貶 3%）→ 達成機率下降", () => {
    expect(monteCarloGoal({ ...base, fxMu: -0.03 }).prob).toBeLessThan(monteCarloGoal(base).prob);
  });
  it("通膨 2%：σ = 0 時和公式一致；機率下降、所需投入增加、本金換成今天的購買力", () => {
    const det = { ...base, sigma: 0, mu: 0.06, fxCost: 0, feePerMonth: 0 };
    const r = monteCarloGoal({ ...det, inflation: 0.02 });
    // 名目終值 ÷ 1.02^5
    const g = Math.log1p(0.06) / 12;
    let V = det.initial;
    for (let k = 0; k < 60; k++) V = (V + det.monthly) * Math.exp(g);
    expect(r.p50[60]).toBeCloseTo(V / 1.02 ** 5, 4);
    const r0 = monteCarloGoal(base);
    const r2 = monteCarloGoal({ ...base, inflation: 0.02 });
    expect(r2.prob).toBeLessThan(r0.prob);
    expect(r2.required[50]).toBeGreaterThan(r0.required[50]);
    expect(r2.principal[60]).toBeLessThan(r0.principal[60]);
    expect(r0.principal[60]).toBe(base.initial + base.monthly * 60);
  });
  it("fxStats：從歷史估計匯率波動與相關", () => {
    const dates = Array.from({ length: 300 }, (_, i) => `d${String(i).padStart(3, "0")}`);
    const close = dates.map((_, i) => 30 * Math.exp(0.004 * Math.sin(i * 1.7)));
    const port = dates.slice(1).map((_, i) => Math.log(close[i + 1] / close[i]) * 2); // 和匯率完全正相關
    const st = fxStats({ time: dates, close }, dates, port)!;
    expect(st.rho).toBeCloseTo(1, 9);
    expect(st.sigma).toBeGreaterThan(0);
    expect(fxStats({ time: dates.slice(0, 10), close: close.slice(0, 10) }, dates, port)).toBeNull();
  });
});
