import { describe, expect, it } from "vitest";
import { applyTourAction, clampStep, isDemoUrl, tourKey, TOUR_STEPS } from "./tour";
import { parseHash } from "./route";
import { EN } from "./i18n-en";

describe("簡報模式", () => {
  it("第一步和最後一步是封面（不框區塊），中間每一步都有要框的區塊", () => {
    expect(TOUR_STEPS[0].selector).toBeUndefined();
    expect(TOUR_STEPS[TOUR_STEPS.length - 1].selector).toBeUndefined();
    for (const s of TOUR_STEPS.slice(1, -1)) expect(s.selector).toBeTruthy();
  });

  it("每一步的網址都是網站真的有的頁面", () => {
    for (const s of TOUR_STEPS) expect(s.href.startsWith("#/")).toBe(true);
    const pages = TOUR_STEPS.map((s) => parseHash(s.href).page);
    expect(pages).toContain("office");
    expect(pages).toContain("allocation");
    expect(parseHash("#//daily").page).toBe("chart");
  });

  it("講稿不要太長（上台一口氣念得完）", () => {
    for (const s of TOUR_STEPS) expect(s.text.length).toBeLessThanOrEqual(70);
  });

  it("每一步的標題和講稿都有英文（步驟文字是變數，i18n.test 掃不到）", () => {
    for (const s of TOUR_STEPS) {
      expect(EN[s.title], s.title).toBeTruthy();
      expect(EN[s.text], s.text).toBeTruthy();
    }
  });

  it("按鍵：方向鍵、翻頁器、Esc；打字時只接 Esc", () => {
    expect(tourKey("ArrowRight")).toBe("next");
    expect(tourKey("PageDown")).toBe("next");
    expect(tourKey("ArrowLeft")).toBe("prev");
    expect(tourKey("PageUp")).toBe("prev");
    expect(tourKey("Escape")).toBe("close");
    expect(tourKey("a")).toBeNull();
    expect(tourKey("ArrowRight", true)).toBeNull();
    expect(tourKey("Escape", true)).toBe("close");
  });

  it("換步：最後一步再按下一步 = 結束；第一步按上一步停在第一步", () => {
    expect(applyTourAction(0, "next", 3)).toBe(1);
    expect(applyTourAction(2, "next", 3)).toBeNull();
    expect(applyTourAction(0, "prev", 3)).toBe(0);
    expect(applyTourAction(1, "close", 3)).toBeNull();
    expect(applyTourAction(1, "last", 3)).toBe(2);
    expect(applyTourAction(2, "first", 3)).toBe(0);
  });

  it("clampStep 與 ?demo", () => {
    expect(clampStep(-3, 5)).toBe(0);
    expect(clampStep(9, 5)).toBe(4);
    expect(clampStep(NaN, 5)).toBe(0);
    expect(isDemoUrl("?demo")).toBe(true);
    expect(isDemoUrl("?x=1&demo=1")).toBe(true);
    expect(isDemoUrl("")).toBe(false);
  });
});
