// 手機版：每一頁都不能出現橫向捲軸（只在 mobile 專案執行）
import { expect, test } from "@playwright/test";
import { expectNoHorizontalScroll, trackErrors } from "./helpers";

for (const [name, path] of [
  ["辦公室（首頁）", "/"],
  ["市場總覽", "/#/market"],
  ["看盤", "/#/VOO/daily"],
  ["走勢比較", "/#/compare/NVDA,AMD,TSM,2330.TW"],
  ["篩選器", "/#/screener"],
  ["投資組合", "/#/portfolio"],
  ["組合分析", "/#/analysis"],
  ["今日總覽", "/#/today"],
  ["ML 實驗室", "/#/lab"],
  ["資產配置", "/#/allocation"],
  ["再平衡", "/#/allocation/rebalance"],
  ["目標試算", "/#/allocation/goal"],
  ["交易日誌", "/#/allocation/journal"],
  ["績效報告", "/#/report"],
] as const) {
  test(`手機版 ${name}頁 @mobile`, async ({ page }) => {
    const t = trackErrors(page);
    await page.goto(path);
    await expect(page.locator(".footer")).toBeVisible();
    await page.waitForLoadState("networkidle");
    await expectNoHorizontalScroll(page);
    // 再用比較窄的手機（iPhone SE／mini 375px）檢查一次：Pixel 7 是 412px，差幾個像素的跑版會漏掉
    await page.setViewportSize({ width: 375, height: 800 });
    await page.waitForTimeout(300);
    await expectNoHorizontalScroll(page);
    await t.expectNoErrors();
  });
}
