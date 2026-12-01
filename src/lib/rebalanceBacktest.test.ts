import { describe, expect, it } from "vitest";
import { DEFAULT_REBALANCE } from "./rebalance";
import { bestValue, compareStrategies, runBacktest, type BacktestInput } from "./rebalanceBacktest";

/** 假資料：兩年的交易日（每月 21 天），A 每天漲 0.1%、B 不動；目標各 50% */
function input(o: Partial<BacktestInput> = {}): BacktestInput {
  const dates: string[] = [];
  for (let m = 0; m < 24; m++) for (let d = 1; d <= 21; d++) dates.push(`${2024 + Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`);
  return {
    dates,
    closes: [dates.map((_, i) => 100 * 1.001 ** i), dates.map(() => 100)],
    assets: [
      { symbol: "A", currency: "USD", isEtf: true, target: 0.5 },
      { symbol: "B", currency: "USD", isEtf: true, target: 0.5 },
    ],
    initialUsd: 20000,
    monthlyUsd: 1000,
    settings: DEFAULT_REBALANCE,
    usdTwd: 32,
    ...o,
  };
}

describe("再平衡回測", () => {
  it("價格不動：時間加權報酬只剩手續費的損失；最後市值 = 投入 − 手續費", () => {
    const inp = input();
    inp.closes = inp.closes.map((c) => c.map(() => 100));
    const r = runBacktest(inp, "monthly");
    expect(r.invested).toBe(20000 + 23 * 1000);
    expect(r.finalValue).toBeCloseTo(r.invested - r.fees, 6);
    expect(r.annReturn).toBeLessThanOrEqual(0);
    expect(r.maxDrawdown).toBeLessThanOrEqual(0);
  });
  it("A 一直漲：每月再平衡最守得住目標，交易最多；只用新資金不賣、交易最少", () => {
    // 沒有新資金、A 每天漲 0.3%：只靠新資金拉不回來，才看得出再平衡的差別
    const inp = input({ monthlyUsd: 0 });
    inp.closes[0] = inp.dates.map((_, i) => 100 * 1.003 ** i);
    const res = compareStrategies(inp);
    const by = Object.fromEntries(res.map((r) => [r.strategy, r]));
    expect(by.monthly.avgMaxDev).toBeLessThan(by.cashOnly.avgMaxDev);
    expect(by.monthly.trades).toBeGreaterThanOrEqual(by.quarterly.trades);
    expect(by.cashOnly.trades).toBeLessThanOrEqual(by.threshold.trades);
    // 一直漲的資產賣掉去買不動的資產 → 報酬比較低（再平衡的代價），只用新資金報酬最高
    expect(by.cashOnly.annReturn).toBeGreaterThanOrEqual(by.monthly.annReturn);
    for (const r of res) {
      expect(r.fees).toBeGreaterThan(0);
      expect(Number.isFinite(r.vol)).toBe(true);
    }
  });
  it("門檻再平衡：區間設很寬就不會賣，結果和只用新資金一樣", () => {
    const inp = input({ settings: { ...DEFAULT_REBALANCE, absPct: 90, relPct: 900, emergencyPct: 95 } });
    const a = runBacktest(inp, "threshold");
    const b = runBacktest(inp, "cashOnly");
    expect(a.trades).toBe(b.trades);
    expect(a.finalValue).toBeCloseTo(b.finalValue, 9);
  });
  it("最划算：報酬差不多時選交易最少的", () => {
    const mk = (strategy: "monthly" | "cashOnly", annReturn: number, trades: number) => ({ strategy, annReturn, trades, vol: 0, maxDrawdown: 0, fees: 0, finalValue: 0, invested: 0, avgMaxDev: 0 });
    expect(bestValue([mk("monthly", 0.081, 50), mk("cashOnly", 0.08, 10)])).toBe("cashOnly");
    expect(bestValue([mk("monthly", 0.09, 50), mk("cashOnly", 0.08, 10)])).toBe("monthly");
    expect(bestValue([])).toBeNull();
  });
});
