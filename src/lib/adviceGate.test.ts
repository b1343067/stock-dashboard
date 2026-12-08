import { describe, expect, it } from "vitest";
import { adviceGate, isBlocked } from "./adviceGate";
import { EN } from "./i18n-en";

const ok = { today: "2026-12-08", kycComplete: true, kycUpdatedAt: "2026-06-01", baseline: "穩健型", profile: "穩健型", targetProfile: "穩健型", dataMissedDays: 0 };

describe("建議前檢查", () => {
  it("資料齊全、沒過期、沒矛盾 → 沒有問題", () => {
    expect(adviceGate(ok)).toEqual([]);
  });
  it("缺漏、過期 → 暫停個人化建議", () => {
    expect(isBlocked(adviceGate({ ...ok, kycComplete: false }))).toBe(true);
    const expired = adviceGate({ ...ok, kycUpdatedAt: "2025-11-01" });
    expect(expired.map((i) => i.id)).toEqual(["kyc-expired"]);
    expect(isBlocked(expired)).toBe(true);
    expect(isBlocked(adviceGate({ ...ok, dataMissedDays: 3 }))).toBe(true);
    expect(isBlocked(adviceGate({ ...ok, dataMissedDays: 2 }))).toBe(false);
  });
  it("矛盾、沒有日期、壓測超出 → 提醒但不擋", () => {
    const r = adviceGate({ ...ok, kycUpdatedAt: undefined, profile: "保守型", targetProfile: "激進型", stressBreaches: [{ name: "股市重挫 30%", loss: 0.24 }] });
    expect(r.map((i) => i.id)).toEqual(["kyc-no-date", "kyc-conflict", "target-mismatch", "stress-股市重挫 30%"]);
    expect(isBlocked(r)).toBe(false);
  });
  it("每段文字都有英文", () => {
    const all = [
      ...adviceGate({ ...ok, kycComplete: false }),
      ...adviceGate({ ...ok, kycUpdatedAt: undefined, profile: "保守型", targetProfile: "激進型", dataMissedDays: 5, stressBreaches: [{ name: "x", loss: 0.5 }] }),
      ...adviceGate({ ...ok, kycUpdatedAt: "2020-01-01" }),
    ];
    for (const i of all) expect(EN[i.text], i.text).toBeTruthy();
  });
});
