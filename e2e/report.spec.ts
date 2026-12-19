// 📄 績效報告（#/report）：只檢查結構與邏輯，不檢查每天會變的數字
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { expectNoHorizontalScroll, trackErrors } from "./helpers";

test("沒有自己的資料 → 範例報告：結論、數字卡片、圖、詳細表格；可下載", async ({ page }) => {
  const t = trackErrors(page);
  await page.goto("/#/portfolio");
  await page.getByRole("link", { name: /績效報告/ }).click();
  await expect(page).toHaveURL(/#\/report/);
  await expect(page.getByRole("heading", { name: "📄 績效報告" })).toBeVisible();
  await expect(page.getByText(/下面是範例資料/)).toBeVisible();

  await page.getByRole("button", { name: "全部", exact: true }).click();
  const verdict = page.locator("section", { has: page.getByRole("heading", { name: /結論/ }) });
  await expect(verdict.locator(".report-verdicts li").first()).toContainText(/這段期間(賺|賠)了/);
  await expect(verdict.locator(".report-verdicts")).toContainText("VOO");
  await expect(verdict.locator(".report-tile")).toHaveCount(6);
  await expect(verdict.locator("canvas").first()).toBeVisible();
  // 範例有賣出 NVDA → 期間賣出表格（詳細數字平常收起來）
  await page.locator(".report-details > summary").click();
  await expect(page.getByRole("heading", { name: "期間賣出（已實現）" })).toBeVisible();
  await expect(page.locator(".report-details")).toContainText("NVDA");

  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /下載報告/ }).click()]);
  expect(download.suggestedFilename()).toMatch(/^performance-report-\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}\.md$/);
  const md = readFileSync((await download.path())!, "utf8");
  expect(md).toContain("# 投資績效報告");
  expect(md).toContain("範例資料");
  expect(md).toContain("本網站僅供學習參考，非投資建議");
  await expectNoHorizontalScroll(page);
  await t.expectNoErrors();
});

test("自己的交易紀錄：不顯示範例提示；換期間與基準；自訂日期", async ({ page }) => {
  const t = trackErrors(page);
  await page.addInitScript(() => {
    localStorage.setItem("stockdash:portfolio:mode", JSON.stringify("transactions"));
    localStorage.setItem(
      "stockdash:portfolio:transactions",
      JSON.stringify([
        { id: "a", date: "2024-02-01", symbol: "VOO", type: "buy", shares: 3, price: 450, fee: 1, amount: 0 },
        { id: "b", date: "2024-08-01", symbol: "QQQ", type: "buy", shares: 2, price: 460, fee: 1, amount: 0 },
        { id: "c", date: "2025-03-03", symbol: "QQQ", type: "sell", shares: 1, price: 480, fee: 1, amount: 0 },
      ]),
    );
  });
  await page.goto("/#/report");
  await expect(page.getByRole("heading", { name: "📄 績效報告" })).toBeVisible();
  await page.getByRole("button", { name: "近 3 年", exact: true }).click();
  await expect(page.locator(".report-verdicts li").first()).toBeVisible();
  await expect(page.getByText(/下面是範例資料/)).toHaveCount(0);
  await expect(page.locator(".report-details")).toContainText("VOO");
  await expect(page.locator(".report-details")).toContainText("QQQ");

  // 基準換成 0050.TW
  await page.getByLabel("比較基準").selectOption("0050.TW");
  await expect(page.locator(".report-verdicts")).toContainText("0050.TW");

  // 自訂期間：只看 2025 年
  await page.getByRole("button", { name: "自訂", exact: true }).click();
  await page.getByLabel("開始").fill("2025-01-01");
  await page.getByLabel("結束").fill("2025-12-31");
  await expect(page.locator("#report-verdict")).toContainText("2025-01-01");
  await expect(page.locator("#report-verdict")).toContainText("2025-12-31");
  await t.expectNoErrors();
});
