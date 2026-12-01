import { describe, expect, it } from "vitest";
import { alignToUniverse, biggestGaps, heldWeights } from "./myPortfolio";
import type { Holding } from "./portfolio";

const h = (symbol: string, shares: number, type: "core" | "short" = "core"): Holding => ({ id: symbol + type, symbol, shares, cost: 1, type, tpPct: null, slPct: null });
const quotes = { VOO: { price: 500, currency: "USD" }, TLT: { price: 100, currency: "USD" }, "0050.TW": { price: 200, currency: "TWD" }, NVDA: { price: 100, currency: "USD" } };

describe("持股 → 權重", () => {
  it("只算核心持股；台股換美元；依市值排序", () => {
    const r = heldWeights([h("VOO", 6), h("TLT", 10), h("0050.TW", 160), h("NVDA", 50, "short")], quotes, 32)!;
    // VOO 3000、TLT 1000、0050 160×200÷32 = 1000 → 60% / 20% / 20%；NVDA 是短線不算
    expect(r.coreOnly).toBe(true);
    expect(r.symbols).toEqual(["VOO", "TLT", "0050.TW"]);
    expect(r.weights.VOO).toBeCloseTo(0.6, 12);
    expect(r.weights["0050.TW"]).toBeCloseTo(0.2, 12);
    expect(r.totalUsd).toBeCloseTo(5000, 9);
  });
  it("沒有核心持股 → 全部都算；同代號合併；沒報價的列出來", () => {
    const r = heldWeights([h("VOO", 1, "short"), h("VOO", 1, "short"), h("XYZ", 5, "short")], quotes, 32)!;
    expect(r.coreOnly).toBe(false);
    expect(r.weights).toEqual({ VOO: 1 });
    expect(r.missing).toEqual(["XYZ"]);
    expect(heldWeights([], quotes, 32)).toBeNull();
  });
  it("對齊資產清單：清單外的拿掉、重新調成 100%", () => {
    const r = heldWeights([h("VOO", 6), h("TLT", 10), h("0050.TW", 160)], quotes, 32)!;
    const a = alignToUniverse(r, ["TLT", "VOO", "GLD"])!;
    expect(a.w[0]).toBeCloseTo(0.25, 12);
    expect(a.w[1]).toBeCloseTo(0.75, 12);
    expect(a.w[2]).toBe(0);
    expect(a.outside).toEqual(["0050.TW"]);
    expect(a.outsideWeight).toBeCloseTo(0.2, 12);
    expect(alignToUniverse(r, ["GLD"])).toBeNull();
  });
  it("差最多的資產", () => {
    expect(biggestGaps(["A", "B", "C"], [0.5, 0.3, 0.2], [0.3, 0.305, 0.395])).toEqual([
      { symbol: "A", mine: 0.5, suggested: 0.3, diff: -0.2 },
      { symbol: "C", mine: 0.2, suggested: 0.395, diff: 0.195 },
    ].map((x) => ({ ...x, diff: expect.closeTo(x.diff, 12) })));
  });
});
