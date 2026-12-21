import { describe, expect, it } from "vitest";
import { checkPercents, sanitizeKyc, sanitizeSettings, sanitizeTarget } from "./allocationStore";

describe("allocationStore", () => {
  it("問卷：只留認得的選項、文字最多 500 字", () => {
    const k = sanitizeKyc({ answers: { inc: "穩定正向", ast: "亂填", hack: "x" }, texts: ["a".repeat(900), 3] });
    expect(k.answers).toEqual({ inc: "穩定正向" });
    expect(k.texts[0]).toHaveLength(500);
    expect(k.texts[1]).toBe("");
    expect(sanitizeKyc("壞掉")).toEqual({ answers: {}, texts: ["", "", ""] });
  });
  it("設定：去重、只留觀察清單的代號、ETF 規模要是正數、估計期 3、5 或 10 年", () => {
    const s = sanitizeSettings({ extra: ["AAPL", "AAPL", "ZZZ", 3], caps: { SMH: 20, X: -1, Y: "a" }, years: 9 }, new Set(["AAPL", "SMH"]));
    expect(s).toEqual({ extra: ["AAPL"], caps: { SMH: 20 }, years: 5, capSource: "latest", universe: "auto", etfOnly: false });
    expect(sanitizeSettings({ universe: "holdings" }).universe).toBe("holdings");
    expect(sanitizeSettings({ etfOnly: true }).etfOnly).toBe(true);
    expect(sanitizeSettings({ etfOnly: "yes" }).etfOnly).toBe(false);
    expect(sanitizeSettings({ years: 3 }).years).toBe(3);
    expect(sanitizeSettings({ years: 10, capSource: "2023" })).toMatchObject({ years: 10, capSource: "2023" });
  });
  it("目標配置：總和調成 1；負數、非數字去掉；全部 0 → null", () => {
    const t = sanitizeTarget({ weights: { VOO: 60, TLT: 40, BAD: -5, X: "a" }, source: "manual", profile: "穩健型", savedAt: "2026-12-01" })!;
    expect(t.weights).toEqual({ VOO: 0.6, TLT: 0.4 });
    expect(t.source).toBe("manual");
    expect(sanitizeTarget({ weights: { VOO: 0 } })).toBeNull();
    expect(sanitizeTarget(null)).toBeNull();
    expect(sanitizeTarget({ weights: { VOO: 1 }, source: "亂填" })!.source).toBe("bl");
  });
  it("手動微調：檢查總和、依比例調成 100%", () => {
    expect(checkPercents({ A: 60, B: 40 }).ok).toBe(true);
    const c = checkPercents({ A: 30, B: 30, C: -1 });
    expect(c.ok).toBe(false);
    expect(c.sum).toBe(60);
    expect(c.scaled).toEqual({ A: 50, B: 50, C: 0 });
  });
  it("依比例調整後總和一定剛好 100（各自四捨五入會變成 99.9／100.1，按了還是存不了）", () => {
    // 三等分：33.3 ×3 = 99.9 → 多出的 0.1 給餘數最大的那一檔
    const thirds = checkPercents({ A: 1, B: 1, C: 1 }).scaled;
    expect(Object.values(thirds).reduce((a, b) => a + b, 0)).toBeCloseTo(100, 9);
    // 亂數權重 200 組：調整後再檢查一定 ok
    let seed = 1;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let k = 0; k < 200; k++) {
      const p = Object.fromEntries(Array.from({ length: 2 + (k % 13) }, (_, i) => [`S${i}`, rnd() * 50]));
      const scaled = checkPercents(p).scaled;
      expect(checkPercents(scaled).ok).toBe(true);
      for (const v of Object.values(scaled)) expect(Math.round(v * 10)).toBeCloseTo(v * 10, 9);
    }
  });
});

describe("目標試算設定", () => {
  it("預設值、範圍限制、null = 用目前的持股／每月投入", async () => {
    const { sanitizeGoal, DEFAULT_GOAL } = await import("./allocationStore");
    expect(sanitizeGoal(null)).toEqual(DEFAULT_GOAL);
    const g = sanitizeGoal({ label: "去澳洲", target: 3000000, years: 99, initial: -5, monthly: 20000, assumption: "亂填", sigmaPct: -1 });
    expect(g).toMatchObject({ label: "去澳洲", years: 40, initial: null, monthly: 20000, assumption: "bl", sigmaPct: 0 });
  });
});
