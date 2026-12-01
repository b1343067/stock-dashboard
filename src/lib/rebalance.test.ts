import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  adviseRebalance,
  bandOf,
  DEFAULT_FEES,
  DEFAULT_REBALANCE,
  driftStatus,
  legacyRebalancePlan,
  mergeTrades,
  nextCheckDate,
  planRebalance,
  portfolioStats,
  sanitizeHistory,
  sanitizeRebalanceSettings,
  tradeFee,
  type RebalanceAsset,
  type RebalanceSettings,
} from "./rebalance";

const S = (o: Partial<RebalanceSettings> = {}): RebalanceSettings => ({ ...DEFAULT_REBALANCE, ...o });
const FX = 32;
/** 範例：4 檔 ETF，價格 100 美元，目標 40／30／20／10 */
const etf = (symbol: string, shares: number, target: number, price = 100): RebalanceAsset => ({ symbol, currency: "USD", isEtf: true, priceUsd: price, shares, target });

describe("手續費", () => {
  it("美股 ETF 每筆 3 美元、個股 0.08%；台股 0.1425% × 折扣、最低 1 元台幣，賣出加交易稅", () => {
    expect(tradeFee({ currency: "USD", isEtf: true }, "buy", 10000, DEFAULT_FEES, FX)).toBe(3);
    expect(tradeFee({ currency: "USD", isEtf: false }, "buy", 10000, DEFAULT_FEES, FX)).toBeCloseTo(8, 10);
    expect(tradeFee({ currency: "TWD", isEtf: true }, "buy", 1000, DEFAULT_FEES, FX)).toBeCloseTo((1000 * 0.1425 * 0.6) / 100, 10);
    expect(tradeFee({ currency: "TWD", isEtf: true }, "sell", 1000, DEFAULT_FEES, FX)).toBeCloseTo(0.855 + 1, 10);
    expect(tradeFee({ currency: "TWD", isEtf: false }, "sell", 1000, DEFAULT_FEES, FX)).toBeCloseTo(0.855 + 3, 10);
    // 很小的金額：最低 1 元台幣
    expect(tradeFee({ currency: "TWD", isEtf: true }, "buy", 1, DEFAULT_FEES, FX)).toBeCloseTo(1 / FX, 10);
    expect(tradeFee({ currency: "USD", isEtf: true }, "buy", 0, DEFAULT_FEES, FX)).toBe(0);
  });
});

describe("容忍區間", () => {
  it("絕對 ±5 個百分點或相對 ±25% 任一超過才算偏離；超過 ±10 個百分點是緊急", () => {
    const b40 = bandOf("A", 0.4, DEFAULT_REBALANCE); // 絕對 5、相對 10 → 超過 5 個百分點就算
    expect(driftStatus(0.049, b40, 10)).toBe("ok");
    expect(driftStatus(0.051, b40, 10)).toBe("drift");
    const b10 = bandOf("A", 0.1, DEFAULT_REBALANCE); // 相對 25% = 2.5 個百分點
    expect(driftStatus(-0.024, b10, 10)).toBe("ok");
    expect(driftStatus(-0.026, b10, 10)).toBe("drift");
    expect(driftStatus(0.101, b40, 10)).toBe("emergency");
    expect(driftStatus(-0.1, b40, 10)).toBe("drift"); // 剛好 10 不算緊急
  });
  it("每檔可以各自設定", () => {
    expect(bandOf("A", 0.2, S({ overrides: { A: { absPct: 2 } } }))).toEqual({ abs: 0.02, rel: 0.05 });
  });
});

describe("只用新資金（預設）", () => {
  it("從最低於目標的開始補滿，再換下一檔；不賣出；整股無條件捨去", () => {
    // 目前 50／30／10／10 股 → 權重 50%／30%／10%／10%，目標 40／30／20／10；投入 3,000 美元
    const assets = [etf("A", 50, 0.4), etf("B", 30, 0.3), etf("C", 10, 0.2), etf("D", 10, 0.1)];
    const p = planRebalance(assets, 3000, S(), FX);
    // 新總額 13,000（扣手續費後略少）：最缺的是 C（10% vs 20%）→ 補 16 股；再來 B → 8 股；
    // D、A 只缺 200 多美元，3 美元手續費超過 0.5% → 累積到下次
    expect(p.trades.map((t) => [t.symbol, t.side, t.shares])).toEqual([
      ["C", "buy", 16],
      ["B", "buy", 8],
    ]);
    expect(p.skipped.map((x) => [x.symbol, x.reason])).toEqual([
      ["D", "fee"],
      ["A", "fee"],
    ]);
    expect(p.totalFee).toBe(6);
    expect(p.leftoverCash).toBeCloseTo(3000 - 1600 - 800 - 6, 9);
    expect(p.after.reduce((a, b) => a + b, 0) + p.leftoverCash / 13000 - 1).toBeLessThan(1e-9);
  });
  it("手續費超過金額 0.5% → 不買、累積到下次（3 美元的 ETF 至少要買 600 美元）", () => {
    const assets = [etf("A", 50, 0.5), etf("B", 50, 0.5)];
    const p = planRebalance(assets, 500, S(), FX);
    expect(p.trades).toEqual([]);
    expect(p.skipped[0]).toMatchObject({ symbol: "A", reason: "fee" });
    expect(p.leftoverCash).toBe(500);
    // 門檻調成 2% 就會買（各買 2 股 = 200 美元，手續費 1.5%）
    expect(planRebalance(assets, 500, S({ minTradeFeePct: 2 }), FX).trades).toHaveLength(2);
  });
  it("錢不夠一股 → 標示「不到一股」", () => {
    const p = planRebalance([etf("A", 1, 0.5, 5000), etf("B", 1, 0.5, 5000)], 1000, S(), FX);
    expect(p.skipped[0]).toMatchObject({ reason: "share" });
  });
  it("新資金拉不回區間 → 列出還在區間外的資產（建議改完整再平衡）", () => {
    const p = planRebalance([etf("A", 80, 0.5), etf("B", 20, 0.5)], 1000, S(), FX);
    expect(p.stillOut.sort()).toEqual(["A", "B"]);
  });
});

describe("完整再平衡", () => {
  it("新資金不夠時才賣超配的資產（超配最多的先賣），賣完再買回低配的", () => {
    const assets = [etf("A", 70, 0.4), etf("B", 20, 0.3), etf("C", 10, 0.3)];
    const p = planRebalance(assets, 0, S({ mode: "full" }), FX);
    const sells = p.trades.filter((t) => t.side === "sell");
    expect(sells.map((t) => t.symbol)).toEqual(["A"]);
    expect(sells[0].shares).toBe(30);
    // 偏離都回到容忍區間內
    p.after.forEach((w, i) => expect(Math.abs(w - assets[i].target)).toBeLessThan(0.05));
    // 有交易到的資產不會再出現「不到一股」之類的提醒
    const traded = new Set(p.trades.map((t) => t.symbol));
    expect(p.skipped.filter((x) => traded.has(x.symbol))).toEqual([]);
  });
  it("都在區間內 → 只用新資金，不賣", () => {
    const p = planRebalance([etf("A", 42, 0.4), etf("B", 58, 0.6)], 1000, S({ mode: "full" }), FX);
    expect(p.trades.every((t) => t.side === "buy")).toBe(true);
    expect(p.noSellNeeded).toBe(true);
  });
  it("同一檔的買賣合併成一筆", () => {
    const m = mergeTrades(
      [
        { symbol: "A", side: "buy", shares: 5, priceUsd: 100, amountUsd: 500, feeUsd: 3 },
        { symbol: "A", side: "sell", shares: 8, priceUsd: 100, amountUsd: 800, feeUsd: 3 },
        { symbol: "B", side: "buy", shares: 1, priceUsd: 10, amountUsd: 10, feeUsd: 3 },
      ],
      [etf("A", 0, 0), etf("B", 0, 0)],
      DEFAULT_FEES,
      FX,
    );
    expect(m).toEqual([
      { symbol: "A", side: "sell", shares: 3, priceUsd: 100, amountUsd: 300, feeUsd: 3 },
      { symbol: "B", side: "buy", shares: 1, priceUsd: 10, amountUsd: 10, feeUsd: 3 },
    ]);
  });
  it("台股換成美元計算、賣出含交易稅", () => {
    const tw: RebalanceAsset = { symbol: "0050.TW", currency: "TWD", isEtf: true, priceUsd: 6, shares: 3000, target: 0.3 };
    const p = planRebalance([tw, etf("VOO", 10, 0.7, 500)], 0, S({ mode: "full" }), FX);
    const sell = p.trades.find((t) => t.symbol === "0050.TW")!;
    expect(sell.side).toBe("sell");
    expect(sell.feeUsd).toBeCloseTo(sell.amountUsd * (0.1425 * 0.6 + 0.1) / 100, 9);
  });
});

describe("成本效益", () => {
  it("組合報酬、波動、夏普值（現金當作無風險）", () => {
    const st = portfolioStats([0.5, 0.5], [0.1, 0.05], [[0.04, 0], [0, 0.01]], 0.02);
    expect(st.ret).toBeCloseTo(0.075, 12);
    expect(st.vol).toBeCloseTo(Math.sqrt(0.0125), 12);
    expect(portfolioStats([0.5, 0], [0.1, 0], [[0.04, 0], [0, 0]], 0.02, 0.5).ret).toBeCloseTo(0.06, 12);
  });
  it("手續費佔總資產 > 0.1% 而且波動改善 < 0.25 個百分點 → 這次不動；緊急時一定執行", () => {
    const base = { totalFee: 30, totalValue: 20000, volBefore: 0.15, volAfter: 0.149, tradeCount: 3, emergency: false };
    expect(adviseRebalance(base, DEFAULT_REBALANCE)).toBe("skip");
    expect(adviseRebalance({ ...base, volAfter: 0.14 }, DEFAULT_REBALANCE)).toBe("go");
    expect(adviseRebalance({ ...base, totalFee: 10 }, DEFAULT_REBALANCE)).toBe("go");
    expect(adviseRebalance({ ...base, emergency: true }, DEFAULT_REBALANCE)).toBe("go");
    expect(adviseRebalance({ ...base, tradeCount: 0 }, DEFAULT_REBALANCE)).toBe("nothing");
  });
});

describe("檢查頻率與紀錄", () => {
  it("下次建議檢查日：每月 +1 個月、每季 +3 個月；月底不跳月；沒做過 → 今天", () => {
    expect(nextCheckDate("2026-11-15", "monthly", "x")).toBe("2026-12-15");
    expect(nextCheckDate("2026-01-31", "monthly", "x")).toBe("2026-02-28");
    expect(nextCheckDate("2026-11-30", "quarterly", "x")).toBe("2027-02-28");
    expect(nextCheckDate(null, "monthly", "2026-12-01")).toBe("2026-12-01");
  });
  it("紀錄：壞掉的去掉、依日期排序", () => {
    const h = sanitizeHistory([{ date: "2026-12-01", totalFeeUsd: 6, trades: [{ symbol: "A", shares: 1, amountUsd: 1, feeUsd: 3 }, { x: 1 }] }, { date: 5 }, { date: "2026-11-01", totalFeeUsd: 3 }, null]);
    expect(h.map((r) => r.date)).toEqual(["2026-11-01", "2026-12-01"]);
    expect(h[1].trades).toHaveLength(1);
    expect(sanitizeHistory("壞掉")).toEqual([]);
  });
  it("設定：預設值、範圍限制、每檔門檻", () => {
    const s = sanitizeRebalanceSettings({ mode: "full", absPct: -3, overrides: { A: { absPct: 3, relPct: "x" }, B: {} }, fees: { usEtfFlat: 5 } });
    expect(s.mode).toBe("full");
    expect(s.absPct).toBe(0.1);
    expect(s.overrides).toEqual({ A: { absPct: 3 } });
    expect(s.fees.usEtfFlat).toBe(5);
    expect(s.fees.usStockPct).toBe(0.08);
    expect(sanitizeRebalanceSettings(null)).toEqual(DEFAULT_REBALANCE);
  });
});

describe("原本 Python 版的 rebalance_plan", () => {
  const ref = JSON.parse(readFileSync("src/lib/__fixtures__/robo-reference.json", "utf8")) as {
    tickers: string[];
    rebalance: { holdings: Record<string, number>; weights: number[]; contrib: number; rows: { t: string; buy_a: number | string; buy_b: number | string; after: number }[] };
  };
  it("方案 A（依缺口比例）、方案 B（集中補足）、交易後權重都一樣", () => {
    const r = ref.rebalance;
    const out = legacyRebalancePlan(r.holdings, r.weights, ref.tickers, r.contrib);
    r.rows.forEach((row, i) => {
      // 原本金額 ≤ 0.5 美元時顯示「—」
      expect(row.buy_a === "—" ? 0 : (row.buy_a as number)).toBeCloseTo(out.buyA[i] > 0.5 ? out.buyA[i] : 0, 9);
      expect(row.buy_b === "—" ? 0 : (row.buy_b as number)).toBeCloseTo(out.buyB[i] > 0.5 ? out.buyB[i] : 0, 9);
      expect(row.after).toBeCloseTo(out.after[i], 12);
    });
  });
});

describe("寫回投資組合、目前偏離", () => {
  const cur = (s: string) => (s.endsWith(".TW") ? "TWD" : "USD");
  let n = 0;
  const id = () => `n${++n}`;
  it("持股模式：買進重算平均成本（含手續費）、沒有就新增核心持股；賣光就移除；短線不動", async () => {
    const { applyTradesToHoldings } = await import("./rebalance");
    const holdings = [
      { id: "a", symbol: "VOO", shares: 10, cost: 400, type: "core" as const, tpPct: null, slPct: null },
      { id: "b", symbol: "TLT", shares: 5, cost: 90, type: "core" as const, tpPct: null, slPct: null },
      { id: "c", symbol: "VOO", shares: 3, cost: 450, type: "short" as const, tpPct: 20, slPct: 10 },
    ];
    const out = applyTradesToHoldings(
      holdings,
      [
        { symbol: "VOO", side: "buy", shares: 10, priceUsd: 500, amountUsd: 5000, feeUsd: 3 },
        { symbol: "TLT", side: "sell", shares: 5, priceUsd: 95, amountUsd: 475, feeUsd: 3 },
        { symbol: "0050.TW", side: "buy", shares: 100, priceUsd: 6, amountUsd: 600, feeUsd: 0.5 },
      ],
      cur,
      32,
      id,
    );
    expect(out.find((h) => h.id === "a")).toMatchObject({ shares: 20, cost: (4000 + 5000 + 3) / 20 });
    expect(out.find((h) => h.symbol === "TLT")).toBeUndefined();
    expect(out.find((h) => h.id === "c")).toEqual(holdings[2]);
    expect(out.find((h) => h.symbol === "0050.TW")).toMatchObject({ shares: 100, type: "core", cost: (100 * 192 + 16) / 100 });
  });
  it("交易紀錄模式：原幣價格與手續費", async () => {
    const { tradesToTransactions } = await import("./rebalance");
    const tx = tradesToTransactions([{ symbol: "0050.TW", side: "sell", shares: 10, priceUsd: 6, amountUsd: 60, feeUsd: 0.1 }], "2026-12-01", cur, 32, id);
    expect(tx[0]).toMatchObject({ date: "2026-12-01", symbol: "0050.TW", type: "sell", shares: 10, price: 192, fee: 3.2, amount: 0 });
  });
  it("目前偏離：只看目標裡的資產；超過 10 個百分點 → 緊急", async () => {
    const { currentDrift } = await import("./rebalance");
    const d = currentDrift({ VOO: 0.6, TLT: 0.4 }, { VOO: 7500, TLT: 2500, NVDA: 99999 }, DEFAULT_REBALANCE);
    expect(d.total).toBe(10000);
    expect(d.rows[0]).toMatchObject({ symbol: "VOO", status: "emergency" });
    expect(d.rows[0].dev).toBeCloseTo(0.15, 12);
    expect(d.emergency).toBe(true);
    expect(currentDrift({ VOO: 1 }, {}, DEFAULT_REBALANCE).emergency).toBe(false);
  });
});
