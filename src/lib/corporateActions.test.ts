import { describe, expect, it } from "vitest";
import { adjustForSplits, applySplit, priceOnlyCloses, splitsToReview, staleTickers } from "./corporateActions";

describe("價格報酬 vs 總報酬", () => {
  it("從還原價格推回不含息的價格（和 Yahoo 的調整方式互為反向）", () => {
    // 實際價格：100、101、99（除息 2 元）、100；用 Yahoo 的方式做出還原價格
    const time = ["d1", "d2", "d3", "d4"];
    const raw = [100, 101, 99, 100];
    const factor = 1 - 2 / 101; // 除息日 d3 之前的每天乘上這個因子
    const adj = [100 * factor, 101 * factor, 99, 100];
    const back = priceOnlyCloses(time, adj, [{ date: "d3", amount: 2 }]);
    back.forEach((v, i) => expect(v).toBeCloseTo(raw[i], 9));
    // 總報酬（還原）比價格報酬多出股利
    const total = adj[3] / adj[0] - 1;
    const price = back[3]! / back[0]! - 1;
    expect(total).toBeGreaterThan(price);
  });
  it("兩次股利也能推回；沒有股利 → 不變", () => {
    const time = ["a", "b", "c", "d", "e"];
    const raw = [50, 51, 50, 52, 51];
    const f2 = 1 - 1 / 52; // e 除息 1 元
    const f1 = 1 - 0.5 / 51; // c 除息 0.5 元（要用 c 前一天的實際價格）
    const adj = [50 * f1 * f2, 51 * f1 * f2, 50 * f2, 52 * f2, 51];
    const back = priceOnlyCloses(time, adj, [
      { date: "c", amount: 0.5 },
      { date: "e", amount: 1 },
    ]);
    back.forEach((v, i) => expect(v).toBeCloseTo(raw[i], 9));
    expect(priceOnlyCloses(["a", "b"], [1, 2], [])).toEqual([1, 2]);
  });
});

describe("股票分割", () => {
  const h = (symbol: string, shares: number, cost: number) => ({ id: symbol, symbol, shares, cost, type: "core" as const, tpPct: null, slPct: null });
  it("需要確認的分割：持有、近 180 天、沒處理過", () => {
    const splits = { NVDA: [{ date: "2026-06-10", ratio: 10 }], AAPL: [{ date: "2020-08-31", ratio: 4 }] };
    expect(splitsToReview(["NVDA", "AAPL", "VOO"], splits, {}, "2026-08-01")).toEqual([{ symbol: "NVDA", date: "2026-06-10", ratio: 10 }]);
    expect(splitsToReview(["NVDA"], splits, { NVDA: "2026-06-10" }, "2026-08-01")).toEqual([]);
    expect(splitsToReview(["NVDA"], splits, {}, "2027-06-01")).toEqual([]); // 太久以前
  });
  it("套用分割：股數 ×10、成本 ÷10，總成本不變；其他股票不動", () => {
    const out = applySplit([h("NVDA", 5, 1200), h("VOO", 1, 400)], "NVDA", 10);
    expect(out[0]).toMatchObject({ shares: 50, cost: 120 });
    expect(out[0].shares * out[0].cost).toBeCloseTo(6000, 9);
    expect(out[1]).toMatchObject({ shares: 1, cost: 400 });
  });
  it("交易紀錄：分割日之前的買賣才調整；股利不動", () => {
    const tx = [
      { id: "1", date: "2024-01-02", symbol: "NVDA", type: "buy" as const, shares: 2, price: 500, fee: 3, amount: 0 },
      { id: "2", date: "2024-07-01", symbol: "NVDA", type: "buy" as const, shares: 10, price: 120, fee: 3, amount: 0 },
      { id: "3", date: "2024-03-01", symbol: "NVDA", type: "dividend" as const, shares: 0, price: 0, fee: 0, amount: 1 },
    ];
    const r = adjustForSplits(tx, { NVDA: [{ date: "2024-06-10", ratio: 10 }] });
    expect(r.adjusted).toBe(1);
    expect(r.tx[0]).toMatchObject({ shares: 20, price: 50, fee: 3 });
    expect(r.tx[1]).toEqual(tx[1]);
    expect(r.tx[2]).toEqual(tx[2]);
  });
});

describe("下市／併購", () => {
  it("比同市場最新日期落後超過 7 個平日 → 列出，保留最後價格", () => {
    const list = [
      { symbol: "VOO", currency: "USD", lastDate: "2026-11-30", lastClose: 600 },
      { symbol: "OLD", currency: "USD", lastDate: "2026-11-10", lastClose: 12.3 },
      { symbol: "0050.TW", currency: "TWD", lastDate: "2026-11-28", lastClose: 200 },
    ];
    expect(staleTickers(list)).toEqual([{ symbol: "OLD", lastDate: "2026-11-10", lastClose: 12.3 }]);
  });
});

describe("小工具", () => {
  it("splitsOf、sanitizeHandled", async () => {
    const { splitsOf, sanitizeHandled } = await import("./corporateActions");
    expect(splitsOf({ tickers: [{ symbol: "A" }, { symbol: "B", splits: [{ date: "2025-01-02", ratio: 2 }] }] })).toEqual({ B: [{ date: "2025-01-02", ratio: 2 }] });
    expect(splitsOf(null)).toEqual({});
    expect(sanitizeHandled({ A: "2025-01-02", B: 3, C: "x" })).toEqual({ A: "2025-01-02" });
    expect(sanitizeHandled([1])).toEqual({});
  });
});
