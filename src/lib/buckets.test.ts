import { describe, expect, it } from "vitest";
import { coreTarget, dropFromTarget, sanitizeCash, bucketMix, bucketSync, bucketsValid, bucketValues, DEFAULT_BUCKETS, sanitizeBuckets, splitEtf } from "./buckets";
import type { Holding } from "./portfolio";

const h = (symbol: string, shares: number, type: "core" | "short"): Holding => ({ id: symbol, symbol, shares, cost: 1, type, tpPct: null, slPct: null });
const quotes = { VOO: { price: 100, currency: "USD" }, NVDA: { price: 50, currency: "USD" }, "0050.TW": { price: 320, currency: "TWD" } };

describe("核心／衛星／現金", () => {
  it("持股依類型分到核心、衛星；台股換美元；沒報價的列出來", () => {
    const v = bucketValues([h("VOO", 7, "core"), h("0050.TW", 100, "core"), h("NVDA", 4, "short"), h("XYZ", 1, "short")], quotes, 32, 100);
    expect(v.coreUsd).toBeCloseTo(700 + 1000, 9);
    expect(v.satUsd).toBe(200);
    expect(v.cashUsd).toBe(100);
    expect(v.missing).toEqual(["XYZ"]);
  });

  it("衛星超過上限就提醒；核心、現金偏離 5 個百分點以上才提醒", () => {
    // 核心 600、衛星 300、現金 100 → 60／30／10，目標 70／20／10
    const m = bucketMix({ coreUsd: 600, satUsd: 300, cashUsd: 100, missing: [] }, DEFAULT_BUCKETS)!;
    const [core, sat, cash] = m.rows;
    expect(core.pct).toBeCloseTo(60, 9);
    expect(core.status).toBe("under");
    expect(core.moveUsd).toBeCloseTo(100, 9);
    expect(sat.status).toBe("over");
    expect(sat.moveUsd).toBeCloseTo(-100, 9);
    expect(cash.status).toBe("ok");
    expect(m.attention).toBe(true);
  });

  it("衛星低於上限不是問題、也不用補", () => {
    const m = bucketMix({ coreUsd: 850, satUsd: 50, cashUsd: 100, missing: [] }, DEFAULT_BUCKETS)!;
    const sat = m.rows[1];
    expect(sat.status).toBe("ok");
    expect(sat.moveUsd).toBe(0);
    expect(m.rows[0].status).toBe("over"); // 核心 85% > 70+5
  });

  it("沒有任何資產 → null", () => {
    expect(bucketMix({ coreUsd: 0, satUsd: 0, cashUsd: 0, missing: [] }, DEFAULT_BUCKETS)).toBeNull();
  });

  it("換算成投資組合的短線上限（分母核心＋衛星）與再平衡的現金目標（分母核心＋現金）", () => {
    expect(bucketSync({ core: 70, sat: 20, cash: 10 })).toEqual({ shortCapPct: 22.2, cashTargetPct: 12.5 });
    expect(bucketSync({ core: 80, sat: 20, cash: 0 })).toEqual({ shortCapPct: 20, cashTargetPct: 0 });
    expect(bucketSync({ core: 0, sat: 0, cash: 100 })).toEqual({ shortCapPct: 0, cashTargetPct: 99 });
  });

  it("目標要加總 100；壞掉的資料用預設", () => {
    expect(bucketsValid({ core: 60, sat: 25, cash: 15 })).toBe(true);
    expect(bucketsValid({ core: 60, sat: 25, cash: 10 })).toBe(false);
    expect(sanitizeBuckets({ core: 60, sat: 25, cash: 15 })).toEqual({ core: 60, sat: 25, cash: 15 });
    expect(sanitizeBuckets({ core: 60, sat: 25, cash: 10 })).toEqual(DEFAULT_BUCKETS);
    expect(sanitizeBuckets("x")).toEqual(DEFAULT_BUCKETS);
    expect(sanitizeBuckets({ core: -1, sat: 51, cash: 50 })).toEqual(DEFAULT_BUCKETS);
  });

  it("ETF／個股／不知道", () => {
    const r = splitEtf(["VOO", "NVDA", "NEW"], { VOO: { quoteType: "ETF" }, NVDA: { quoteType: "EQUITY" }, NEW: null });
    expect(r).toEqual({ etfs: ["VOO"], stocks: ["NVDA"], unknown: ["NEW"] });
  });

  it("再平衡只管核心：衛星（短線）持有、沒有核心部位的股票從目標拿掉，其他調成 100%", () => {
    const w = { VOO: 0.5, TLT: 0.3, NVDA: 0.2 };
    const r = coreTarget(w, [h("VOO", 1, "core"), h("NVDA", 5, "short")]);
    expect(r.dropped).toEqual(["NVDA"]);
    expect(r.weights!.VOO).toBeCloseTo(0.625, 12);
    expect(r.weights!.TLT).toBeCloseTo(0.375, 12);
    // 同一檔也有核心部位 → 保留
    expect(coreTarget(w, [h("NVDA", 1, "core"), h("NVDA", 5, "short")]).dropped).toEqual([]);
    // 沒有衛星 → 原樣
    expect(coreTarget(w, []).weights).toBe(w);
    // 全部被拿掉
    expect(coreTarget({ NVDA: 1 }, [h("NVDA", 5, "short")]).weights).toBeNull();
  });

  it("避險現金", () => {
    expect(sanitizeCash(50000)).toBe(50000);
    expect(sanitizeCash(-1)).toBe(0);
    expect(sanitizeCash("x")).toBe(0);
  });
});

describe("dropFromTarget", () => {
  it("拿掉一檔後其他按比例調回 100%", () => {
    const w = dropFromTarget({ VOO: 0.5, TLT: 0.3, NVDA: 0.2 }, ["NVDA"])!;
    expect(w.VOO).toBeCloseTo(0.625);
    expect(w.TLT).toBeCloseTo(0.375);
    expect(w.NVDA).toBeUndefined();
  });
  it("全部拿掉回傳 null", () => {
    expect(dropFromTarget({ NVDA: 1 }, ["NVDA"])).toBeNull();
  });
});
