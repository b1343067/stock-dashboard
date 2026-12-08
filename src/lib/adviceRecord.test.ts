import { describe, expect, it } from "vitest";
import { adviceFileName, buildAdviceRecord } from "./adviceRecord";

describe("可審查的建議單", () => {
  const rec = buildAdviceRecord({
    now: new Date("2026-12-08T03:04:05Z"),
    profile: "穩健型",
    lambda: 5,
    kycUpdatedAt: "2026-12-01",
    dataDate: "2026-12-05",
    estimation: { from: "2021-12-06", to: "2026-12-05", years: 5, capSource: "latest", rf: 0.04, views: 2, universe: "holdings" },
    method: "bl",
    tickers: ["AAA", "BBB", "CCC"],
    weights: [0.6, 0.4, 0],
    rationale: ["範例理由"],
    checks: [{ id: "x", level: "warn", text: "問卷是 {0} 填的", params: ["2025-01-01"] }],
    stress: [{ scenario: "股市重挫 30%", loss: 0.21234 }],
  });
  it("明確標示不是交易指令、需要本人核准；有版本與資料日期", () => {
    expect(rec.isOrder).toBe(false);
    expect(rec.approval.required).toBe(true);
    expect(rec.versions.dataDate).toBe("2026-12-05");
    expect(rec.versions.model).toMatch(/robo-/);
    expect(rec.id).toBe("adv-20261208030405");
  });
  it("權重只留 > 0 的；檢查文字代入參數；壓測數字四捨五入", () => {
    expect(rec.recommendation.weights).toEqual({ AAA: 0.6, BBB: 0.4 });
    expect(rec.checks[0].text).toBe("問卷是 2025-01-01 填的");
    expect(rec.stress[0].loss).toBe(0.2123);
    expect(rec.assumptions.length).toBeGreaterThanOrEqual(3);
  });
  it("檔名", () => expect(adviceFileName(new Date(2026, 11, 8, 9, 5))).toBe("stockdash-advice-20261208-0905.json"));
});
