import { describe, expect, it } from "vitest";
import { buyIndices, clampStart, commonStart, dcaFee, defaultStart, runDca, sanitizeDca, type DcaSettings } from "./dca";

const noFee: DcaSettings = { monthly: 1000, day: 1, start: "2024-01", feePct: 0, minFee: 0 };

/** 產生 from～to 每個平日一筆的價格 */
function weekdays(from: string, to: string, price: (date: string, i: number) => number) {
  const time: string[] = [];
  const close: number[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000) {
    const d = new Date(t);
    if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
    const s = d.toISOString().slice(0, 10);
    time.push(s);
    close.push(price(s, time.length - 1));
  }
  return { time, close };
}

describe("buyIndices", () => {
  it("每月指定日，遇到假日延到下一個交易日", () => {
    const p = weekdays("2024-01-01", "2024-03-31", () => 1);
    // 2024-01-06 是週六 → 01-08；02-06 週二；03-06 週三
    expect(buyIndices(p.time, "2024-01", 6).map((i) => p.time[i])).toEqual(["2024-01-08", "2024-02-06", "2024-03-06"]);
  });
  it("扣款日在資料最後一天之後就不買；沒填開始月份從第一筆資料那個月開始", () => {
    const p = weekdays("2024-01-10", "2024-03-05", () => 1);
    expect(buyIndices(p.time, "", 6).map((i) => p.time[i])).toEqual(["2024-01-10", "2024-02-06"]);
  });
  it("資料中間缺一整段（超過下個扣款日）→ 那個月跳過，不會同一天扣兩次", () => {
    const time = ["2024-01-02", "2024-01-03", "2024-03-04", "2024-03-05"];
    expect(buyIndices(time, "2024-01", 1)).toEqual([0, 2]);
  });
});

describe("runDca（台股）", () => {
  it("價格不變、沒有手續費 → 投入多少就是多少", () => {
    const p = weekdays("2024-01-01", "2024-03-29", () => 100);
    const r = runDca(p, "TWD", noFee, null)!;
    expect(r.buys).toHaveLength(3);
    expect(r.invested).toBe(3000);
    expect(r.value).toBeCloseTo(3000, 9);
    expect(r.totalReturnPct).toBeCloseTo(0, 9);
    expect(r.shares).toBeCloseTo(30, 9);
  });

  it("第一個月 100 元、之後 200 元：買到 10＋5 股，市值 3,000、報酬 +50%；一次投入會更多", () => {
    const p = weekdays("2024-01-01", "2024-02-29", (d) => (d < "2024-02-01" ? 100 : 200));
    const r = runDca(p, "TWD", noFee, null)!;
    expect(r.shares).toBeCloseTo(15, 9);
    expect(r.value).toBeCloseTo(3000, 9);
    expect(r.totalReturnPct).toBeCloseTo(50, 9);
    expect(r.lumpSumValue).toBeCloseTo(4000, 9); // 2,000 元第一天全買 20 股 × 200
  });

  it("手續費：金額 × 費率，最低 1 元；扣掉手續費才拿去買", () => {
    expect(dcaFee(5000, 0.1425, 1)).toBeCloseTo(7.125, 9);
    expect(dcaFee(500, 0.1425, 1)).toBe(1);
    const p = weekdays("2024-01-01", "2024-01-31", () => 100);
    const r = runDca(p, "TWD", { ...noFee, monthly: 500, feePct: 0.1425, minFee: 1 }, null)!;
    expect(r.totalFees).toBe(1);
    expect(r.shares).toBeCloseTo(4.99, 9);
    expect(r.invested).toBe(500); // 投入含手續費
  });

  it("最慘的時候與最大跌幅", () => {
    // 1 月 100、2 月跌到 50、3 月回到 100
    const p = weekdays("2024-01-01", "2024-03-29", (d) => (d >= "2024-02-01" && d < "2024-03-01" ? 50 : 100));
    // 每月 15 號扣款：1/15 用 100 元買、2/1 跌到 50（還沒扣第二筆）、2/15 用 50 元買
    const r = runDca(p, "TWD", { ...noFee, day: 15 }, null)!;
    expect(r.worstDate).toBe("2024-02-01");
    expect(r.worstPct).toBeCloseTo(-50, 9);
    expect(r.maxDrawdownPct).toBeCloseTo(-50, 9);
    // 2 月用 50 元買到 20 股，3 月回到 100 → 賺錢（低點多買的好處）
    expect(r.value).toBeGreaterThan(r.invested);
  });

  it("價格每年穩定成長 10% → 年化報酬（XIRR）約 10%", () => {
    const p = weekdays("2020-01-01", "2024-12-31", (d) => 100 * Math.pow(1.1, (Date.parse(d) - Date.parse("2020-01-01")) / (365 * 86_400_000)));
    const r = runDca(p, "TWD", { ...noFee, start: "2020-01" }, null)!;
    expect(r.buys).toHaveLength(60);
    expect(r.annualPct!).toBeCloseTo(10, 0);
  });

  it("沒有資料、每月 0 元 → null（頁面顯示提示，不會壞）", () => {
    expect(runDca({ time: [], close: [] }, "TWD", noFee, null)).toBeNull();
    expect(runDca(weekdays("2024-01-01", "2024-02-29", () => 1), "TWD", { ...noFee, monthly: 0 }, null)).toBeNull();
  });
});

describe("runDca（美股，含匯率）", () => {
  const p = weekdays("2024-01-01", "2024-02-29", () => 10);
  it("買進用當天匯率換美元，市值用每天的匯率換回台幣", () => {
    // 1 月匯率 30、2 月 33：價格不變，但美元升值 10% → 以台幣計賺 10%（第一筆）
    const fx = { time: ["2024-01-01", "2024-02-01"], close: [30, 33] };
    const r = runDca(p, "USD", noFee, fx)!;
    // 第一筆 1000/30/10 = 3.333 股、第二筆 1000/33/10 = 3.0303 股
    expect(r.shares).toBeCloseTo(1000 / 300 + 1000 / 330, 9);
    expect(r.value).toBeCloseTo(r.shares * 10 * 33, 9);
    expect(r.totalReturnPct).toBeCloseTo(5, 9);
    expect(r.fxApprox).toBe(false);
  });
  it("匯率歷史不夠早 → 用最早的匯率並標示近似；完全沒有歷史 → 用最新匯率", () => {
    const r = runDca(p, "USD", noFee, { time: ["2024-02-01"], close: [32] })!;
    expect(r.fxApprox).toBe(true);
    expect(runDca(p, "USD", noFee, null, 31)!.value).toBeCloseTo(2000, 9);
    expect(runDca(p, "USD", noFee, null)).toBeNull(); // 連最新匯率都沒有
  });
});

describe("開始月份", () => {
  it("比較時用最晚開始的那一檔；開始月份限制在資料範圍內", () => {
    expect(commonStart([{ time: ["2016-12-12"], close: [1] }, { time: ["2020-06-01", "2020-06-02"], close: [null, 2] }])).toBe("2020-06");
    expect(commonStart([{ time: [], close: [] }])).toBeNull();
    expect(clampStart("2010-01", "2016-12", "2026-12")).toBe("2016-12");
    expect(clampStart("2030-01", "2016-12", "2026-12")).toBe("2026-12");
    expect(clampStart("壞掉", "2016-12", "2026-12")).toBe("2016-12");
  });
  it("預設 10 年前；資料不到 10 年就從第一個完整月份開始", () => {
    expect(defaultStart("2016-12", "2026-12-10")).toBe("2017-01");
    expect(defaultStart("2010-01", "2026-12-10")).toBe("2016-12");
    expect(defaultStart("2020-12", "2026-12-10")).toBe("2021-01");
  });
  it("sanitizeDca 擋掉壞掉的設定", () => {
    expect(sanitizeDca({ monthly: -5, day: 31, start: "x", feePct: 99, minFee: "a" })).toEqual({ monthly: 5000, day: 6, start: "", feePct: 0.1425, minFee: 1 });
    expect(sanitizeDca({ monthly: 3000, day: 16, start: "2018-05", feePct: 0.05, minFee: 0 })).toEqual({ monthly: 3000, day: 16, start: "2018-05", feePct: 0.05, minFee: 0 });
  });
});
