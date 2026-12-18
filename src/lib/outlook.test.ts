import { describe, expect, it } from "vitest";
import { outlook } from "./outlook";

describe("未來一年預期 outlook", () => {
  it("夏普值 =（報酬 − 無風險）÷ 波動", () => {
    expect(outlook(0.08, 0.16, 0.04).sharpe).toBeCloseTo(0.25, 10);
    expect(outlook(0.08, 0, 0.04).sharpe).toBeNull();
  });

  it("沒有波動 → 範圍就是預期報酬本身、不會賠錢", () => {
    const o = outlook(0.05, 0, 0.02);
    expect(o.low).toBeCloseTo(0.05, 10);
    expect(o.high).toBeCloseTo(0.05, 10);
    expect(o.lossProb).toBe(0);
  });

  it("範圍是 90% 區間：中位數在中間、波動越大範圍越寬、賠錢機率越高", () => {
    const a = outlook(0.07, 0.1, 0.04);
    const b = outlook(0.07, 0.25, 0.04);
    // 對數報酬中位數 = ln(1.07) − σ²/2 → 範圍上下界的幾何平均 = 中位數
    expect(Math.sqrt((1 + a.low) * (1 + a.high))).toBeCloseTo(Math.exp(Math.log(1.07) - 0.005), 10);
    expect(b.high - b.low).toBeGreaterThan(a.high - a.low);
    expect(b.lossProb).toBeGreaterThan(a.lossProb);
    expect(a.lossProb).toBeGreaterThan(0.2);
    expect(a.lossProb).toBeLessThan(0.3);
  });
});
