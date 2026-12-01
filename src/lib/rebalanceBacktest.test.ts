import { describe, expect, it } from "vitest";
import { DEFAULT_REBALANCE } from "./rebalance";
import { bestValue, compareStrategies, runBacktest, SPECS, specKey, type BacktestInput, type BacktestResult } from "./rebalanceBacktest";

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
const spec = (rule: (typeof SPECS)[number]["rule"], destination: (typeof SPECS)[number]["destination"] = "target") => ({ rule, destination });

describe("再平衡回測", () => {
  it("價格不動：最後市值 = 投入 − 全部成本（手續費＋價差）；報酬只剩成本的損失", () => {
    const inp = input();
    inp.closes = inp.closes.map((c) => c.map(() => 100));
    const r = runBacktest(inp, spec("calendarMonthly"));
    expect(r.invested).toBe(20000 + 23 * 1000);
    expect(r.finalValue).toBeCloseTo(r.invested - r.costs, 6);
    expect(r.costs).toBeGreaterThan(r.fees);
    expect(r.annReturn).toBeLessThanOrEqual(0);
  });

  describe("A 每天漲 0.3%、沒有新資金（只靠新資金拉不回來，才看得出差別）", () => {
    const inp = input({ monthlyUsd: 0 });
    inp.closes[0] = inp.dates.map((_, i) => 100 * 1.003 ** i);
    const res = compareStrategies(inp);
    const by = Object.fromEntries(res.map((r) => [specKey(r.spec), r])) as Record<string, BacktestResult>;
    it("比較表有 9 種政策", () => {
      expect(res.map((r) => specKey(r.spec))).toEqual(SPECS.map(specKey));
    });
    it("每月日曆式最守得住目標；只用新資金不賣、偏離最大、報酬最高（一直漲的不會被賣掉）", () => {
      expect(by["calendarMonthly:target"].avgMaxDev).toBeLessThan(by["cashOnly:target"].avgMaxDev);
      expect(by["calendarMonthly:target"].trades).toBeGreaterThanOrEqual(by["calendarQuarterly:target"].trades);
      expect(by["cashOnly:target"].annReturn).toBeGreaterThanOrEqual(by["calendarMonthly:target"].annReturn);
    });
    it("目的地：回到邊界的週轉率 < 回到目標", () => {
      expect(by["hybrid:edge"].turnover).toBeLessThan(by["hybrid:target"].turnover);
      expect(by["threshold:edge"].turnover).toBeLessThan(by["threshold:target"].turnover);
    });
    it("門檻式每天檢查：超過緊急門檻的天數不會比混合式多", () => {
      expect(by["threshold:target"].emergencyDays).toBeLessThanOrEqual(by["hybrid:target"].emergencyDays);
    });
  });

  it("容忍區間設很寬：混合式、門檻式都不會賣，結果和只用新資金一樣", () => {
    const inp = input({ settings: { ...DEFAULT_REBALANCE, absPct: 90, relPct: 900, emergencyPct: 95 } });
    const a = runBacktest(inp, spec("hybrid"));
    const b = runBacktest(inp, spec("threshold"));
    const c = runBacktest(inp, spec("cashOnly"));
    expect(a.trades).toBe(c.trades);
    expect(b.finalValue).toBeCloseTo(c.finalValue, 9);
  });

  it("最划算：報酬差不多時選全部成本最低的", () => {
    const mk = (rule: "calendarMonthly" | "cashOnly", annReturn: number, costs: number) => ({ spec: spec(rule), annReturn, costs, trades: 0, vol: 0, maxDrawdown: 0, fees: 0, turnover: 0, finalValue: 0, invested: 0, avgMaxDev: 0, emergencyDays: 0 });
    expect(bestValue([mk("calendarMonthly", 0.081, 50), mk("cashOnly", 0.08, 10)])).toBe("cashOnly:target");
    expect(bestValue([mk("calendarMonthly", 0.09, 50), mk("cashOnly", 0.08, 10)])).toBe("calendarMonthly:target");
    expect(bestValue([])).toBeNull();
  });
});
