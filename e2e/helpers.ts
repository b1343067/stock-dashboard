// 測試共用工具
import { expect, type Page } from "@playwright/test";
export type { Page };

/**
 * 收集頁面上的 JavaScript 錯誤。測試結束時呼叫 expectNoErrors()，
 * 只要畫面有任何錯誤（包含被錯誤邊界接住的）就算失敗。
 */
export function trackErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    // /api（即時報價、新聞）失敗是預期中的狀況：本機 vite preview 沒有 Vercel 函式，
    // 網頁會退回收盤資料並顯示提示，所以瀏覽器的「資源載入失敗」不算錯誤
    if (m.type() === "error" && !(m.text().startsWith("Failed to load resource") && m.location().url.includes("/api/"))) errors.push(m.text());
  });
  return {
    errors,
    async expectNoErrors() {
      await expect(page.locator(".fatal"), "畫面不應出現「畫面發生錯誤」").toHaveCount(0);
      expect(errors, "不應有 JavaScript 錯誤").toEqual([]);
    },
  };
}

/** 頁面不能出現橫向捲軸 */
export async function expectNoHorizontalScroll(page: Page) {
  // 用 clientWidth 而不是 window.innerWidth：手機模擬（isMobile）時，頁面被撐寬後瀏覽器會把
  // innerWidth 一起放大（縮小顯示整頁），兩者相減永遠是 0，測不出橫向捲軸（ML 實驗室就是這樣漏掉的）
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, "不應出現橫向捲軸").toBeLessThanOrEqual(0);
}
