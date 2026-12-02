import { describe, expect, it } from "vitest";
import type { Holding } from "./portfolio";
import { realizedSummary, sanitizeRealized, sellHolding } from "./sell";

// 範例資料（不是任何人的真實持股）
const h = (id: string, symbol: string, shares: number, cost: number): Holding => ({ id, symbol, shares, cost, type: "short", tpPct: null, slPct: null });
const list = [h("a", "AAA", 10, 100), h("b", "BBB", 5, 50)];
const id = () => "new-id";

describe("持股模式賣出", () => {
  it("賣一部分：股數扣掉、成本不變；已實現損益 = 股數 ×（成交價 − 成本）− 手續費", () => {
    const r = sellHolding(list, "a", { shares: 4, price: 130, fee: 2, date: "2026-12-01" }, "USD", id);
    if ("error" in r) throw new Error(r.error);
    expect(r.holdings[0]).toMatchObject({ symbol: "AAA", shares: 6, cost: 100 });
    expect(r.holdings).toHaveLength(2);
    expect(r.record).toMatchObject({ id: "new-id", symbol: "AAA", shares: 4, price: 130, cost: 100, fee: 2, pnl: 118, currency: "USD" });
  });
  it("全部賣完 → 這檔從持股移除", () => {
    const r = sellHolding(list, "b", { shares: 5, price: 40, fee: 0, date: "2026-12-01" }, "USD", id);
    if ("error" in r) throw new Error(r.error);
    expect(r.holdings.map((x) => x.symbol)).toEqual(["AAA"]);
    expect(r.record.pnl).toBe(-50);
  });
  it("錯誤：超過持有、股數 0、沒有成交價、找不到", () => {
    expect(sellHolding(list, "a", { shares: 11, price: 1, fee: 0, date: "2026-12-01" }, "USD", id)).toEqual({ error: "賣出股數不能超過持有的股數" });
    expect(sellHolding(list, "a", { shares: 0, price: 1, fee: 0, date: "2026-12-01" }, "USD", id)).toEqual({ error: "賣出股數要大於 0" });
    expect(sellHolding(list, "a", { shares: 1, price: 0, fee: 0, date: "2026-12-01" }, "USD", id)).toEqual({ error: "請輸入成交價" });
    expect(sellHolding(list, "x", { shares: 1, price: 1, fee: 0, date: "2026-12-01" }, "USD", id)).toEqual({ error: "找不到這筆持股" });
  });
  it("浮點數：0.3 股賣 0.1＋0.2 也算全部賣完", () => {
    const r = sellHolding([h("c", "CCC", 0.3, 10)], "c", { shares: 0.1 + 0.2, price: 10, fee: 0, date: "2026-12-01" }, "USD", id);
    expect("error" in r ? r.error : r.holdings).toEqual([]);
  });
});

describe("券商用先進先出：填這次賣出的總成本", () => {
  // 範例：兩批各 3 股，早的一批便宜。平均成本 100，賣出早的那批（總成本 270、每股 90）
  const lots = [h("t", "TTT", 6, 100)];
  it("損益和對帳單一致：收入 = 股數 × 成交價 − 手續費，損益 = 收入 − 這批成本", () => {
    const r = sellHolding(lots, "t", { shares: 3, price: 120, fee: 1, date: "2026-12-01", costTotal: 270 }, "USD", id);
    if ("error" in r) throw new Error(r.error);
    expect(r.record.pnl).toBe(89); // 359 − 270
    expect(r.record.cost).toBe(90);
    // 剩下 3 股的平均成本 = (600 − 270) ÷ 3 = 110 → 總成本不變
    expect(r.holdings[0]).toMatchObject({ shares: 3, cost: 110 });
  });
  it("預覽：收入、成本、損益、報酬率", async () => {
    const { sellPreview } = await import("./sell");
    expect(sellPreview({ shares: 6, cost: 100 }, { shares: 3, price: 120, fee: 1, costTotal: 270 })).toEqual({ proceeds: 359, cost: 270, pnl: 89, pct: (89 / 270) * 100 });
    // 沒填成本 → 股數 × 平均成本
    expect(sellPreview({ shares: 6, cost: 100 }, { shares: 3, price: 120, fee: 0 }).cost).toBe(300);
  });
  it("成本不合理 → 錯誤", () => {
    expect(sellHolding(lots, "t", { shares: 3, price: 120, fee: 0, date: "2026-12-01", costTotal: -1 }, "USD", id)).toEqual({ error: "成本不能是負的" });
    expect(sellHolding(lots, "t", { shares: 3, price: 120, fee: 0, date: "2026-12-01", costTotal: 700 }, "USD", id)).toEqual({ error: "這次的成本超過全部持股的成本" });
  });
});

describe("已實現損益紀錄", () => {
  it("讀回來的格式檢查：壞的略過、新的在前", () => {
    const raw = [
      { id: "1", date: "2026-01-02", symbol: "AAA", currency: "USD", shares: 1, price: 10, cost: 5, fee: 0, pnl: 5 },
      { id: "2", date: "2026-03-02", symbol: "0050.TW", currency: "TWD", shares: 100, price: 200, cost: 190, fee: 30 },
      { date: "bad", symbol: "X", shares: 1, price: 1, cost: 1 },
      "junk",
    ];
    const r = sanitizeRealized(raw);
    expect(r.map((x) => x.id)).toEqual(["2", "1"]);
    expect(r[0].pnl).toBe(970);
    expect(sanitizeRealized({})).toEqual([]);
  });
  it("合計換美元", () => {
    const r = sanitizeRealized([
      { id: "1", date: "2026-01-02", symbol: "AAA", currency: "USD", shares: 1, price: 110, cost: 100, fee: 0 },
      { id: "2", date: "2026-01-03", symbol: "0050.TW", currency: "TWD", shares: 10, price: 100, cost: 132, fee: 0 },
    ]);
    expect(realizedSummary(r, 32)).toEqual({ totalUsd: 0, count: 2, wins: 1 });
  });
});

describe("錯誤訊息都有英文", () => {
  it("sellHolding 的每個錯誤", async () => {
    const { EN } = await import("./i18n-en");
    for (const msg of ["找不到這筆持股", "賣出股數要大於 0", "賣出股數不能超過持有的股數", "請輸入成交價", "手續費不能是負的", "請輸入日期", "成本不能是負的", "這次的成本超過全部持股的成本"]) expect(EN[msg], msg).toBeTruthy();
  });
});
