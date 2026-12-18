// 資產配置「一步一步」導覽（預設）：問卷做完 → 下一步 → 下一步，一次只看一段；可切回「全部顯示」
import { expect, test } from "@playwright/test";
import { expectNoHorizontalScroll, trackErrors, type Page } from "./helpers";

async function fillKyc(page: Page) {
  const pick = { 收入: "穩定正向", 可投資資產: "50-300萬", 流動性需求: "低 (閒置資金)", 投資期限: "10年以上", 負債狀況: "無負債" };
  for (const [label, value] of Object.entries(pick)) await page.getByRole("combobox", { name: label }).selectOption(value);
}

const next = (page: Page) => page.getByRole("button", { name: "下一步 →" });
const title = (page: Page) => page.locator(".alloc-guide-title");

test("導覽模式：問卷沒填完不能往下；填完一步一步看到最後，可以切回全部顯示", async ({ page }) => {
  const errs = trackErrors(page);
  await page.goto("/#/allocation");

  // 預設是「一步一步」，從問卷開始，只看得到問卷
  await expect(page.getByRole("radio", { name: "一步一步" })).toHaveAttribute("aria-checked", "true");
  await expect(title(page)).toContainText("填問卷");
  await expect(page.locator(".alloc-guide-bar li")).toHaveCount(7);
  await expect(page.getByRole("heading", { name: "② 資產與估計期" })).toHaveCount(0);
  await expect(next(page)).toBeDisabled();
  await expect(page.getByText("5 題都回答完才能到下一步。")).toBeVisible();
  // 步驟列上後面的步驟也不能直接點
  await expect(page.locator(".alloc-guide-bar li").nth(2).getByRole("button")).toBeDisabled();

  await fillKyc(page);
  await expect(page.locator(".alloc-profile-name")).toHaveText("激進型");
  await next(page).click();

  // ② 資產
  await expect(title(page)).toContainText("選資產");
  await expect(page.locator(".alloc-chip")).toHaveCount(10);
  await expect(page.locator(".alloc-guide-bar li").first()).toHaveClass(/done/);
  await next(page).click();

  // ③ 建議配置：權重比較
  await expect(title(page)).toContainText("建議配置");
  await expect(page.locator(".wbars-table tbody tr")).toHaveCount(10);
  // 未來一年預期：沒有自己的持股 → BL 建議＋市值權重兩列，直接看得到（不用點開）
  const outlook = page.locator(".alloc-outlook");
  await expect(outlook.getByRole("heading", { name: "🔮 未來一年預期" })).toBeVisible();
  await expect(outlook.locator("tbody tr")).toHaveCount(2);
  await expect(outlook).toContainText("（參考）");
  await next(page).click();

  // ④ 對照：沒有自己的持股 → 提示可以先跳過
  await expect(title(page)).toContainText("比一比");
  await expect(page.getByText(/還沒有輸入自己的持股/)).toBeVisible();
  await next(page).click();

  // ⑤ 壓力測試：一進來就展開（不用再點一次）
  await expect(title(page)).toContainText("壓力測試");
  await expect(page.locator("details.stress")).toHaveAttribute("open", "");
  await next(page).click();

  // ⑥ 回測：也是直接展開
  await expect(title(page)).toContainText("回測");
  await expect(page.locator("details.wf")).toHaveAttribute("open", "");
  await next(page).click();

  // ⑦ 完成：目標配置＋下一步的連結，沒有「下一步」按鈕
  await expect(title(page)).toContainText("存成目標配置");
  await expect(page.getByRole("button", { name: "儲存為我的目標配置" })).toBeVisible();
  await expect(page.getByRole("link", { name: /再平衡：要買賣多少/ })).toHaveAttribute("href", "#/allocation/rebalance");
  await expect(next(page)).toHaveCount(0);

  // 上一步、點步驟列跳回去
  await page.getByRole("button", { name: "← 上一步" }).click();
  await expect(title(page)).toContainText("回測");
  await page.locator(".alloc-guide-bar li").first().getByRole("button").click();
  await expect(title(page)).toContainText("填問卷");

  // 切到「全部顯示」：所有區塊都出來，步驟列消失；重新整理後還記得
  await page.getByRole("radio", { name: "全部顯示" }).click();
  await expect(page.locator(".alloc-guide-bar")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "④ 配置結果" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("radio", { name: "全部顯示" })).toHaveAttribute("aria-checked", "true");
  await errs.expectNoErrors();
});

test("導覽模式：問卷已經做過 → 直接從建議配置開始", async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem(
      "stockdash:allocation:kyc",
      JSON.stringify({ answers: { inc: "穩定正向", ast: "50-300萬", liq: "低 (閒置資金)", hor: "10年以上", lia: "無負債" }, texts: ["", "", ""] }),
    ),
  );
  const errs = trackErrors(page);
  await page.goto("/#/allocation");
  await expect(title(page)).toContainText("建議配置");
  await errs.expectNoErrors();
});

test("導覽模式：手機每一步都沒有橫向捲軸 @mobile", async ({ page }) => {
  await page.goto("/#/allocation");
  await fillKyc(page);
  for (let i = 0; i < 7; i++) {
    await expectNoHorizontalScroll(page);
    if (i < 6) await next(page).click();
  }
});
