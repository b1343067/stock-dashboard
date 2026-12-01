// 目標試算（#/allocation/goal）與交易日誌分析（#/allocation/journal）
// 持股、交易都用明顯的範例數字（儲存庫是公開的）。
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { expectNoHorizontalScroll, trackErrors } from "./helpers";

const TARGET = { weights: { VOO: 0.6, TLT: 0.25, GLD: 0.15 }, source: "manual" };

test("目標試算：用目標配置算機率、每月需要投入；投入越多機率越高；設定會記住", async ({ page }) => {
  const errs = trackErrors(page);
  await page.addInitScript((t) => localStorage.setItem("stockdash:allocation:target", JSON.stringify(t)), TARGET);
  await page.goto("/#/allocation/goal");
  await page.getByLabel("目標金額（台幣）").fill("2000000");
  await page.getByLabel(/起始金額/).fill("500000");
  await page.getByLabel(/每月投入（台幣，空白/).fill("10000");
  const prob = async () => Number((await page.locator(".goal-prob").innerText()).replace("%", ""));
  await expect(page.locator(".goal-prob")).toHaveText(/\d+%/);
  const p1 = await prob();
  await expect(page.locator(".alloc-frontier svg")).toBeVisible();
  await expect(page.locator("#goal-result").locator("xpath=..").locator("tbody tr")).toHaveCount(3);
  await page.getByLabel(/每月投入（台幣，空白/).fill("40000");
  await expect.poll(prob).toBeGreaterThan(p1);
  // 改成自己輸入的假設
  await page.getByLabel("預期報酬與波動的假設").selectOption("manual");
  await expect(page.getByLabel("年報酬（%）")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("年報酬（%）")).toBeVisible();
  await expect(page.getByLabel(/每月投入（台幣，空白/)).toHaveValue("40000");
  await errs.expectNoErrors();
});

test("目標試算：沒有目標配置時提示，可以改用自己輸入的假設", async ({ page }) => {
  await page.goto("/#/allocation/goal");
  await expect(page.getByText("還沒有目標配置，無法用配置算預期報酬。")).toBeVisible();
  await page.getByLabel("預期報酬與波動的假設").selectOption("manual");
  await expect(page.locator(".goal-prob")).toHaveText(/\d+%/);
});

test("交易日誌：範例 CSV → 先進先出配對、勝率、和 VOO 比；上傳檔案也可以", async ({ page }) => {
  const errs = trackErrors(page);
  await page.goto("/#/allocation/journal");
  await page.getByRole("button", { name: "用範例試試看" }).click();
  const stats = page.locator(".jr-kpis");
  await expect(stats).toContainText("66.7%"); // 3 筆裡 2 筆賺錢
  await expect(page.locator("#jr-stats").locator("xpath=..").locator("tbody tr")).toHaveCount(3);
  await expect(page.getByText("還沒賣掉：VOO 3 股")).toBeVisible();
  // 上傳自己的檔案（純英文路徑，見 CLAUDE.md）
  const dir = mkdtempSync(join(tmpdir(), "journal-"));
  const file = join(dir, "my.csv");
  writeFileSync(file, "date,ticker,action,shares,price\n2024-01-02,VOO,BUY,2,400\n2024-06-03,VOO,SELL,3,480\n");
  await page.locator('input[type="file"]').setInputFiles(file);
  await expect(page.locator("#jr-stats").locator("xpath=..").locator("tbody tr")).toHaveCount(1);
  await expect(page.locator(".warn-text")).toContainText("超過持有股數");
  // 重新整理後還在（存在 localStorage）
  await page.reload();
  await expect(page.locator("#jr-stats").locator("xpath=..").locator("tbody tr")).toHaveCount(1);
  await errs.expectNoErrors();
});

test("交易日誌：分析網站的交易紀錄；從投資組合頁的交易紀錄可以進入", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("stockdash:portfolio:mode", JSON.stringify("transactions"));
    localStorage.setItem(
      "stockdash:portfolio:transactions",
      JSON.stringify([
        { id: "t1", date: "2024-01-02", symbol: "VOO", type: "buy", shares: 2, price: 400, fee: 3, amount: 0 },
        { id: "t2", date: "2024-06-03", symbol: "VOO", type: "sell", shares: 2, price: 480, fee: 3, amount: 0 },
      ]),
    );
  });
  await page.goto("/#/portfolio");
  await page.getByRole("link", { name: /交易日誌分析/ }).click();
  await expect(page).toHaveURL(/#\/allocation\/journal/);
  await expect(page.getByRole("radio", { name: /網站的交易紀錄（2 筆）/ })).toHaveAttribute("aria-checked", "true");
  await expect(page.locator(".jr-kpis")).toContainText("100.0%");
});

test("目標試算、交易日誌：手機版沒有橫向捲軸 @mobile", async ({ page }) => {
  await page.addInitScript((t) => localStorage.setItem("stockdash:allocation:target", JSON.stringify(t)), TARGET);
  await page.goto("/#/allocation/goal");
  await expect(page.locator(".goal-prob")).toBeVisible();
  await expectNoHorizontalScroll(page);
  await page.goto("/#/allocation/journal");
  await page.getByRole("button", { name: "用範例試試看" }).click();
  await expect(page.locator(".jr-kpis")).toBeVisible();
  await expectNoHorizontalScroll(page);
});

test("目標試算：通膨越高、台幣升值，達成機率越低", async ({ page }) => {
  const errs = trackErrors(page);
  await page.goto("/#/allocation/goal");
  await page.getByRole("combobox", { name: "預期報酬與波動的假設" }).selectOption("manual");
  const prob = async () => Number((await page.locator(".goal-prob").textContent())!.replace("%", ""));
  await page.getByLabel(/通膨/).fill("0");
  await page.getByLabel(/計入匯率風險/).uncheck();
  const base = await prob();
  await page.getByLabel(/通膨/).fill("4");
  await expect(page.getByText(/今天的購買力（通膨每年 4%）/)).toBeVisible();
  expect(await prob()).toBeLessThanOrEqual(base);
  await page.getByLabel(/計入匯率風險/).check();
  await page.getByLabel(/美元兌台幣每年變動/).fill("-5");
  expect(await prob()).toBeLessThanOrEqual(base);
  const g = await page.evaluate(() => JSON.parse(localStorage.getItem("stockdash:allocation:goal") ?? "{}"));
  expect(g).toMatchObject({ inflationPct: 4, fxRisk: true, fxMuPct: -5 });
  await errs.expectNoErrors();
});
