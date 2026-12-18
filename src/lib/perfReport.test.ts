import { describe, expect, it } from "vitest";
import { alphaBeta, buildReport, periodRange, reportFileName, reportMarkdown, reportVerdicts, weekKey, type PriceHist, type ReportInput } from "./perfReport";
import type { Transaction } from "./transactions";

const days = ["2026-01-05", "2026-01-06", "2026-01-07", "2026-01-08"];
const hist = (close: number[], currency = "USD"): PriceHist => ({ time: days.slice(0, close.length), close, currency });
let n = 0;
const tx = (date: string, symbol: string, type: Transaction["type"], shares: number, price: number, fee = 0, amount = 0): Transaction => ({
  id: `x${++n}`, date, symbol, type, shares, price, fee, amount,
});
const base = (over: Partial<ReportInput>): ReportInput => ({
  txs: [],
  prices: {},
  bench: { ...hist([100, 100, 100, 100]), symbol: "VOO" },
  fx: null,
  latestFx: 32,
  rf: 0,
  start: "2026-01-01",
  end: "2026-01-31",
  ...over,
});

describe("績效報告 buildReport", () => {
  it("中途加碼：時間加權報酬不受投入金額影響（每天 +10% → 21%），賺賠 = 期末 − 投入", () => {
    const r = buildReport(base({
      prices: { AAA: hist([100, 110, 121]) },
      txs: [tx("2026-01-05", "AAA", "buy", 10, 100), tx("2026-01-06", "AAA", "buy", 10, 110)],
      bench: { ...hist([100, 110, 121]), symbol: "VOO" },
    }))!;
    expect(r.twr).toBeCloseTo(0.21, 10);
    expect(r.buysUsd).toBe(2100);
    expect(r.endValueUsd).toBe(2420);
    expect(r.profitUsd).toBeCloseTo(320, 9);
    expect(r.unrealizedChangeUsd).toBeCloseTo(320, 9);
    // 基準走勢一模一樣 → 同樣的錢買基準也賺一樣多
    expect(r.bench.ret).toBeCloseTo(0.21, 10);
    expect(r.benchSameMoney.profitUsd).toBeCloseTo(320, 9);
    expect(r.series.port.at(-1)).toBeCloseTo(21, 8);
  });

  it("股利算報酬；賣出的已實現損益用移動平均成本", () => {
    const r = buildReport(base({
      prices: { AAA: hist([100, 100, 120, 120]) },
      txs: [
        tx("2026-01-05", "AAA", "buy", 10, 100),
        tx("2026-01-06", "AAA", "dividend", 0, 0, 0, 5),
        tx("2026-01-07", "AAA", "sell", 5, 120, 1),
      ],
    }))!;
    expect(r.dividendsUsd).toBe(5);
    expect(r.sellsUsd).toBe(599);
    expect(r.realizedUsd).toBeCloseTo(99, 9); // 5 × (120 − 100) − 1
    // 賺賠 = 期末 600 − 投入 1000 + 拿回 599 + 股利 5 = 204
    expect(r.profitUsd).toBeCloseTo(204, 9);
    expect(r.saleStats).toMatchObject({ count: 1, wins: 1 });
    expect(r.twr).toBeCloseTo(1.005 * 1.2 * (599 + 600) / 1200 - 1 + 0, 6);
  });

  it("起始日在中間：之前的買進算期初市值，不算這段期間的投入", () => {
    const r = buildReport(base({
      prices: { AAA: hist([100, 110, 121, 121]) },
      txs: [tx("2026-01-05", "AAA", "buy", 10, 100)],
      start: "2026-01-07",
    }))!;
    expect(r.startValueUsd).toBe(1100);
    expect(r.buysUsd).toBe(0);
    expect(r.profitUsd).toBeCloseTo(110, 9);
    expect(r.twr).toBeCloseTo(0.1, 10);
    expect(r.clampedStart).toBe(false);
  });

  it("起始日早於第一筆交易 → 自動調到第一筆交易；台股依匯率換美元", () => {
    const r = buildReport(base({
      prices: { "0050.TW": hist([100, 100, 110], "TWD") },
      txs: [tx("2026-01-06", "0050.TW", "buy", 320, 100)],
      latestFx: 32,
    }))!;
    expect(r.clampedStart).toBe(true);
    expect(r.start).toBe("2026-01-06");
    expect(r.buysUsd).toBeCloseTo(1000, 9);
    expect(r.endValueUsd).toBeCloseTo(1100, 9);
  });

  it("持股模式：股數不變、沒有投入；已實現紀錄另外列出", () => {
    const r = buildReport(base({
      prices: { AAA: hist([100, 105, 110, 99]) },
      initial: { AAA: 10 },
      extraRealized: [{ date: "2026-01-06", symbol: "BBB", pnl: 50, currency: "USD" }],
    }))!;
    expect(r.approx).toBe(true);
    expect(r.startValueUsd).toBe(1000);
    expect(r.profitUsd).toBeCloseTo(-10, 9);
    expect(r.twr).toBeCloseTo(-0.01, 10);
    expect(r.maxDrawdown).toBeCloseTo(99 / 110 - 1, 10);
    expect(r.realizedUsd).toBe(50);
  });

  it("沒有價格的股票列在 missing、不算進來；全部沒有價格 → null", () => {
    const r = buildReport(base({
      prices: { AAA: hist([100, 110]) },
      txs: [tx("2026-01-05", "AAA", "buy", 1, 100), tx("2026-01-05", "ZZZ", "buy", 1, 50)],
    }))!;
    expect(r.missing).toEqual(["ZZZ"]);
    expect(r.buysUsd).toBe(100);
    expect(buildReport(base({ txs: [tx("2026-01-05", "ZZZ", "buy", 1, 50)] }))).toBeNull();
  });
});

describe("alpha 與 β（週報酬迴歸）", () => {
  it("組合 = 2 倍基準 → β = 2、alpha = 0；少於 8 週不算", () => {
    const b = [0.01, -0.02, 0.015, 0.03, -0.01, 0.005, -0.004, 0.02, 0.01, -0.03];
    const s = alphaBeta(b.map((x) => 2 * x), b, 0)!;
    expect(s.beta).toBeCloseTo(2, 10);
    expect(s.alpha).toBeCloseTo(0, 10);
    expect(s.corr).toBeCloseTo(1, 10);
    expect(alphaBeta(b.slice(0, 7), b.slice(0, 7), 0)).toBeNull();
  });

  it("每週固定多賺 0.5% → alpha ≈ 26%／年、t 值很大", () => {
    const b = [0.01, -0.02, 0.015, 0.03, -0.01, 0.005, -0.004, 0.02, 0.01, -0.03];
    const noise = [0.001, -0.001, 0.0005, -0.0005, 0.001, -0.001, 0, 0.0002, -0.0002, 0];
    const s = alphaBeta(b.map((x, i) => x + 0.005 + noise[i]), b, 0)!;
    expect(s.alpha).toBeCloseTo(0.26, 1);
    expect(s.tStat).toBeGreaterThan(5);
  });

  it("weekKey：同一週的日子分到同一組（星期一）", () => {
    expect(weekKey("2026-01-05")).toBe("2026-01-05");
    expect(weekKey("2026-01-09")).toBe("2026-01-05");
    expect(weekKey("2026-01-11")).toBe("2026-01-05");
    expect(weekKey("2026-01-12")).toBe("2026-01-12");
  });
});

describe("期間與輸出", () => {
  it("periodRange", () => {
    expect(periodRange("mtd", "2026-12-18")).toEqual({ start: "2026-12-01", end: "2026-12-18" });
    expect(periodRange("ytd", "2026-12-18")).toEqual({ start: "2026-01-01", end: "2026-12-18" });
    expect(periodRange("3m", "2026-12-18").start).toBe("2026-09-18");
    expect(periodRange("1y", "2026-12-18").start).toBe("2025-12-18");
    expect(periodRange("custom", "2026-12-18", { start: "2026-02-01", end: "2026-03-01" })).toEqual({ start: "2026-02-01", end: "2026-03-01" });
    // 自訂日期顛倒 → 退回近 1 年
    expect(periodRange("custom", "2026-12-18", { start: "2026-03-01", end: "2026-02-01" }).start).toBe("2025-12-18");
  });

  it("結論與文字報告：賺賠、和基準比、樣本太少不算 alpha；檔名固定格式", () => {
    const r = buildReport(base({
      prices: { AAA: hist([100, 110, 121]) },
      txs: [tx("2026-01-05", "AAA", "buy", 10, 100)],
    }))!;
    const v = reportVerdicts(r);
    expect(v[0].text).toContain("賺了");
    expect(v[1].text).toContain("VOO");
    expect(v.some((x) => x.text.includes("樣本太少"))).toBe(true);
    const md = reportMarkdown(r, { generated: "2026-12-18", sample: true });
    expect(md).toContain("# 投資績效報告");
    expect(md).toContain("範例資料");
    expect(md).toContain("本網站僅供學習參考，非投資建議");
    expect(reportFileName(r)).toMatch(/^performance-report-\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}\.md$/);
  });
});
