import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { doneCount, findForbidden, pick, reportStale, sectionRefs, validateReport } from "./aiReport";
import type { AiReport } from "./types";

const sample = JSON.parse(readFileSync("public/ai/sample-report.json", "utf8")) as AiReport;
const watch = JSON.parse(readFileSync("config/watchlist.json", "utf8")) as { groups: { tickers: { symbol: string }[] }[] };
const symbols = new Set(watch.groups.flatMap((g) => g.tickers.map((t) => t.symbol)));
const clone = (): AiReport => JSON.parse(JSON.stringify(sample));

describe("validateReport", () => {
  it("範例報告通過檢查（含觀察清單檢查）", () => {
    const r = validateReport(sample, symbols);
    expect(r.errors).toEqual([]);
    expect(r.report?.sample).toBe(true);
    expect(doneCount(sample)).toBe(5);
  });

  it("不是物件、缺少 roles 都判定無效", () => {
    expect(validateReport(null).report).toBeNull();
    expect(validateReport({ ...clone(), roles: undefined }).report).toBeNull();
  });

  it("擋下買賣建議與目標價", () => {
    const r = clone();
    r.roles.tech.sections[0].items[0].text.zh = "NVDA 建議買進";
    const res = validateReport(r);
    expect(res.report).toBeNull();
    expect(res.errors.join()).toContain("禁用詞");
  });

  it("字數與點數上限", () => {
    const r = clone();
    r.roles.tech.summary.zh = "字".repeat(61);
    r.roles.lead.points = r.roles.lead.points!.slice(0, 2);
    const res = validateReport(r);
    expect(res.errors.some((e) => e.includes("超過 60 字"))).toBe(true);
    expect(res.errors.some((e) => e.includes("今日重點"))).toBe(true);
  });

  it("提到觀察清單以外的股票（可能是持股）要擋下", () => {
    const r = clone();
    r.roles.tech.sections[0].items[0].refs = [{ symbol: "MYSECRET" }];
    expect(validateReport(r, symbols).errors.join()).toContain("不在觀察清單");
  });

  it("休假中的角色不用檢查內容；狀態錯誤要擋", () => {
    const r = clone();
    r.roles.news = { status: "off", dataDate: null, summary: { zh: "", en: "" }, sections: [] };
    expect(validateReport(r).errors).toEqual([]);
    (r.roles.news as { status: string }).status = "busy";
    expect(validateReport(r).report).toBeNull();
  });

  it("沒有 zh 或 en 要擋", () => {
    const r = clone();
    r.roles.fundamental.summary = { zh: "只有中文", en: "" };
    expect(validateReport(r).report).toBeNull();
  });
});

describe("findForbidden", () => {
  it("英文 sell-off 是新聞用語，不算建議", () => {
    expect(findForbidden("Tech sell-off deepens")).toBeNull();
    expect(findForbidden("market selloff")).toBeNull();
    expect(findForbidden("We think you should sell")).toBe("sell");
    expect(findForbidden("Buy the dip")).toBe("Buy");
    expect(findForbidden("price target raised")).toBe("price target");
    expect(findForbidden("營收成長")).toBeNull();
  });
});

describe("reportStale / pick", () => {
  it("落後 3 個平日以上算過期", () => {
    expect(reportStale(sample, "2026-11-19")).toBe(false);
    expect(reportStale(sample, "2026-11-24")).toBe(true); // 11/19、20、23 三個平日沒更新
    expect(reportStale({ ...sample, dataDates: { us: null, tw: null, news: null } }, "2026-11-19")).toBe(true);
  });
  it("依語言取文字", () => {
    expect(pick({ zh: "中", en: "en" }, "en")).toBe("en");
    expect(pick({ zh: "中", en: "en" }, "zh")).toBe("中");
  });
});

import { addToIndex, checkDailyReport, validIndex } from "./aiReport";

describe("每日報告發布規則", () => {
  const real = (): AiReport => ({ ...clone(), sample: false });
  it("範例不能當正式報告發布", () => {
    expect(checkDailyReport(sample, symbols).join()).toContain("sample 必須是 false");
    expect(checkDailyReport(real(), symbols)).toEqual([]);
  });
  it("資料過期一定要有 staleNote", () => {
    const r = { ...real(), date: "2026-11-25" };
    for (const k of ["tech", "news", "fundamental", "debate", "lead"] as const) r.roles[k].dataDate = "2026-11-18";
    expect(checkDailyReport(r, symbols).join()).toContain("staleNote");
    r.staleNote = { zh: "美股資料停在 11/18", en: "US data stopped at 11/18" };
    expect(checkDailyReport(r, symbols)).toEqual([]);
  });
  it("dataDate 不能晚於報告日期", () => {
    const r = real();
    r.roles.tech.dataDate = "2026-11-20";
    expect(checkDailyReport(r, symbols).join()).toContain("不能晚於");
  });
  it("索引：新到舊、同一天不重複、超過上限的要刪", () => {
    const { index, removed } = addToIndex({ dates: ["2026-11-18", "2026-11-17"] }, "2026-11-19", 2);
    expect(index.dates).toEqual(["2026-11-19", "2026-11-18"]);
    expect(removed).toEqual(["2026-11-17"]);
    expect(addToIndex(index, "2026-11-19").index.dates).toEqual(["2026-11-19", "2026-11-18"]);
    expect(addToIndex(null, "2026-11-19").index.dates).toEqual(["2026-11-19"]);
    expect(validIndex({ dates: ["2026-11-19"] })).toBe(true);
    expect(validIndex({ dates: ["bad"] })).toBe(false);
  });
});

describe("名牌短名稱", () => {
  it("每個角色都有短名稱與英文", async () => {
    const { ROLE_NAME, ROLE_SHORT } = await import("./aiReport");
    const { EN } = await import("./i18n-en");
    expect(Object.keys(ROLE_SHORT).sort()).toEqual(Object.keys(ROLE_NAME).sort());
    for (const s of Object.values(ROLE_SHORT)) expect(EN[s], s).toBeTruthy();
  });
});

describe("sectionRefs", () => {
  it("去重、照順序、超過上限算成 +N", () => {
    const items = [
      { text: { zh: "a", en: "a" }, refs: [{ symbol: "A", changePct: 1 }, { symbol: "B" }] },
      { text: { zh: "b", en: "b" } },
      { text: { zh: "c", en: "c" }, refs: [{ symbol: "A" }, { symbol: "C" }, { symbol: "D" }] },
    ];
    expect(sectionRefs(items).refs.map((r) => r.symbol)).toEqual(["A", "B", "C", "D"]);
    expect(sectionRefs(items).refs[0].changePct).toBe(1);
    expect(sectionRefs(items, 2)).toEqual({ refs: [{ symbol: "A", changePct: 1 }, { symbol: "B" }], more: 2 });
    expect(sectionRefs([])).toEqual({ refs: [], more: 0 });
  });
});
