import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { analyzeBehavior, assessRisk, baselineProfile, KYC, kycComplete, kycScore, type KycAnswers } from "./riskProfile";

const ref = JSON.parse(readFileSync("src/lib/__fixtures__/robo-reference.json", "utf8")) as { nlp: { in: [string, string, string]; out: [string, string, string] }[] };
const best: KycAnswers = Object.fromEntries(KYC.map((q) => [q.key, q.good[0]]));
const worst: KycAnswers = Object.fromEntries(KYC.map((q) => [q.key, q.options.find((o) => !q.good.includes(o))!]));

describe("riskProfile", () => {
  it("KYC 計分與門檻：0～2 保守、3～4 穩健、5 激進", () => {
    expect(kycScore(best)).toBe(5);
    expect(kycScore(worst)).toBe(0);
    expect([0, 2, 3, 4, 5].map(baselineProfile)).toEqual(["保守型", "保守型", "穩健型", "穩健型", "激進型"]);
    expect(kycScore({ ...best, hor: "1-3年", lia: "高負債壓力" })).toBe(3);
  });
  it("行為問卷：和原本 Python 的 analyze_nlp 結果一樣", () => {
    for (const c of ref.nlp) {
      const r = analyzeBehavior(...c.in);
      expect([r.state, r.advice, r.flag]).toEqual(c.out);
    }
  });
  it("關鍵字判斷順序：害怕類優先（同時出現「賣」和「加碼」→ 保守）", () => {
    expect(analyzeBehavior("跌了我會加碼，但也會賣一點", "", "").flag).toBe("保守");
  });
  it("最後的風險屬性：行為問卷顯示害怕 → 降成保守型，λ = 10", () => {
    expect(assessRisk(best, ["", "", "維持紀律"])).toMatchObject({ profile: "激進型", lambda: 2 });
    expect(assessRisk(best, ["會很焦慮", "", ""])).toMatchObject({ baseline: "激進型", profile: "保守型", lambda: 10 });
    expect(assessRisk({ ...best, lia: "高負債壓力" }, ["", "", ""]).lambda).toBe(5);
  });
  it("問卷有沒有填完", () => {
    expect(kycComplete(best)).toBe(true);
    expect(kycComplete({ ...best, inc: undefined })).toBe(false);
    expect(kycComplete({ ...best, inc: "亂填" })).toBe(false);
  });
});

describe("英文翻譯", () => {
  it("問卷選項、題目、心態與建議、風險屬性名稱都有英文", async () => {
    const { EN } = await import("./i18n-en");
    const { BEHAVIOR_QUESTIONS } = await import("./riskProfile");
    const states = ["", "怕", "加碼", "朋友", "平常"].map((x) => analyzeBehavior(x, "", ""));
    const all = [...KYC.flatMap((q) => [q.label, ...q.options]), ...BEHAVIOR_QUESTIONS, ...states.flatMap((s) => [s.state, s.advice]), "保守型", "穩健型", "激進型"];
    expect(all.filter((s) => !(s in EN))).toEqual([]);
  });
});
