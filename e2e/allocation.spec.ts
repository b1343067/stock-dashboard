// 資產配置（#/allocation）：問卷 → 風險屬性 → BL 配置結果 → 儲存目標配置；資料只存在 localStorage
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { expectNoHorizontalScroll, trackErrors, type Page } from "./helpers";

async function fillKyc(page: Page, aggressive = true) {
  const pick = { 收入: "穩定正向", 可投資資產: "50-300萬", 流動性需求: "低 (閒置資金)", 投資期限: "10年以上", 負債狀況: aggressive ? "無負債" : "高負債壓力" };
  for (const [label, value] of Object.entries(pick)) await page.getByRole("combobox", { name: label }).selectOption(value);
}

// 這個檔案測「全部顯示」模式（所有區塊一次排出來）；「一步一步」導覽在 alloc-guide.spec.ts
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("stockdash:allocation:mode", JSON.stringify("all")));
});

test("資產配置：從投資組合頁進入、填問卷、看結果、儲存目標配置，重新整理後還在", async ({ page }) => {
  const errs = trackErrors(page);
  await page.goto("/#/portfolio");
  await page.getByRole("link", { name: /資產配置/ }).click();
  await expect(page).toHaveURL(/#\/allocation/);
  await expect(page.getByRole("heading", { name: "資產配置" })).toBeVisible();
  await expect(page.locator(".bottom-nav a.active, .tabs a.active").first()).toContainText("組合");

  // 還沒填完：不計算
  await expect(page.getByText("先完成 ① 風險屬性問卷。")).toBeVisible();
  await fillKyc(page);
  await expect(page.locator(".alloc-profile-name")).toHaveText("激進型");
  // 行為問卷寫到「擔心」→ 降成保守型
  await page.getByLabel(/下跌 20%/).fill("我會很擔心");
  await expect(page.locator(".alloc-profile-name")).toHaveText("保守型");
  await expect(page.locator(".alloc-profile")).toContainText("λ = 10");

  // 結果：10 檔資產、三種權重、效率前緣、摘要
  await expect(page.locator(".wbars-table tbody tr")).toHaveCount(10);
  // 效率前緣收在「看詳細數字」裡
  await page.getByText("看詳細數字（效率前緣、配置摘要）").click();
  await expect(page.locator(".alloc-frontier svg")).toBeVisible();
  await expect(page.locator(".alloc-insights li")).toHaveCount(3);

  // 關掉所有觀點 → 重點改成「沒有啟用任何觀點」
  // 觀點是選填的進階功能，收在折疊區塊裡
  await page.getByText("③ 加入你的看法（選填）").click();
  for (const cb of await page.locator(".alloc-view-on input").all()) await cb.uncheck();
  await expect(page.locator(".alloc-insights")).toContainText("沒有啟用任何觀點");

  // 手動微調：總和不是 100 不能存；按「依比例調成 100%」後可以存
  await page.getByLabel("VOO 目標權重（%）").fill("80");
  await expect(page.getByRole("button", { name: "儲存為我的目標配置" })).toBeDisabled();
  await page.getByRole("button", { name: "依比例調成 100%" }).click();
  await page.getByRole("button", { name: "儲存為我的目標配置" }).click();
  await expect(page.locator(".alloc-saved")).toContainText("手動調整");

  // 重新整理：問卷與目標配置都還在（存在 localStorage）
  await page.reload();
  await expect(page.locator(".alloc-profile-name")).toHaveText("保守型");
  await expect(page.locator(".alloc-saved")).toContainText("VOO");
  const stored = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("stockdash:allocation:")).sort());
  expect(stored).toEqual(["stockdash:allocation:bucketCash", "stockdash:allocation:kyc", "stockdash:allocation:mode", "stockdash:allocation:settings", "stockdash:allocation:target", "stockdash:allocation:views"]);
  await errs.expectNoErrors();
});

test("資產配置：加入資產、移除資產", async ({ page }) => {
  const errs = trackErrors(page);
  await page.goto("/#/allocation");
  await fillKyc(page);
  await expect(page.locator(".wbars-table tbody tr")).toHaveCount(10);
  await page.getByLabel("加入資產").selectOption("AAPL");
  await expect(page.locator(".wbars-table tbody tr")).toHaveCount(11);
  await page.getByRole("button", { name: "移除 AAPL" }).click();
  await expect(page.locator(".wbars-table tbody tr")).toHaveCount(10);
  await errs.expectNoErrors();
});

test("資產配置：localStorage 被改壞也不會出錯", async ({ page }) => {
  const errs = trackErrors(page);
  await page.addInitScript(() => {
    localStorage.setItem("stockdash:allocation:kyc", "{壞掉");
    localStorage.setItem("stockdash:allocation:views", JSON.stringify([{ a: "ZZZ" }, 5]));
    localStorage.setItem("stockdash:allocation:target", JSON.stringify({ weights: { VOO: "x" } }));
  });
  await page.goto("/#/allocation");
  await expect(page.getByText("先完成 ① 風險屬性問卷。")).toBeVisible();
  await errs.expectNoErrors();
});

test("資產配置：手機版沒有橫向捲軸 @mobile", async ({ page }) => {
  await page.goto("/#/allocation");
  await fillKyc(page);
  await expect(page.locator(".wbars-table")).toBeVisible();
  await expectNoHorizontalScroll(page);
});

test("資產配置：樣本外驗證、偏誤檢查表、市值來源與 10 年估計期", async ({ page }) => {
  const errs = trackErrors(page);
  await page.goto("/#/allocation");
  await fillKyc(page);
  await expect(page.locator(".wbars-table tbody tr")).toHaveCount(10);

  // 樣本外：展開才計算，四種組合各一列
  await page.getByText(/樣本外驗證：用前 60%/).click();
  const oos = page.locator(".alloc-details", { has: page.locator("summary", { hasText: "樣本外驗證" }) });
  await expect(oos.locator("tbody tr")).toHaveCount(4);
  await expect(oos).toContainText("等權重 1/N");
  // 表格上面有一句結論：建議用哪一個（只會是 BL、MVO 或等權重，市值權重有前視偏誤不列入）
  // 圖：練習 vs 考試（四個方法各兩條）＋考試期間的累積報酬線圖
  await expect(oos.locator(".mini-row")).toHaveCount(4);
  await expect(oos.locator(".mini-row").first().locator(".mini-bar")).toHaveCount(2);
  await expect(oos.locator(".wf-advice h4")).toHaveText(/^結論：用(Black–Litterman|MVO|等權重 1\/N)$/);

  // 偏誤檢查表：四項
  await page.getByText(/偏誤檢查/).first().click();
  await expect(page.locator(".bias-check li")).toHaveCount(4);

  // 市值來源切換、10 年估計期（沒有長歷史的資產會退回日線，不會壞）
  await page.getByText("進階設定（估計期、市值來源）").click();
  await page.getByRole("radio", { name: /固定值/ }).click();
  // 說明文字收在「ⓘ 說明」裡，確認內容有切換就好
  await expect(page.getByText(/和原本的版本一致/)).toBeAttached();
  await page.getByRole("radio", { name: "近 10 年" }).click();
  await expect(page.locator(".wbars-table tbody tr")).toHaveCount(10);
  const s = await page.evaluate(() => JSON.parse(localStorage.getItem("stockdash:allocation:settings") ?? "{}"));
  expect(s).toMatchObject({ years: 10, capSource: "2023" });
  await errs.expectNoErrors();
});

test("資產配置：滾動回測（機器人算的準不準）展開才計算，有實際結果與預測比對", async ({ page }) => {
  const errs = trackErrors(page);
  await page.goto("/#/allocation");
  await fillKyc(page);
  await expect(page.locator(".wbars-table tbody tr")).toHaveCount(10);
  await page.getByText(/回測：機器人算的準不準/).click();
  const wf = page.locator(".wf");
  // 最上面是建議：三個步驟；按下儲存 → 目標配置變成建議的方法
  await expect(wf.locator(".wf-steps > li")).toHaveCount(3);
  await wf.getByRole("button", { name: /存成我的目標配置/ }).click();
  await expect(wf.locator(".wf-done")).toBeVisible();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("stockdash:allocation:target") ?? "null"));
  expect(["bl", "mvo", "equal"]).toContain(saved.source);
  // 詳細數字收起來，展開才看到圖表與表格
  await wf.getByText("看詳細數字").click();
  await expect(wf.locator("table.data-table").first().locator("tbody tr")).toHaveCount(4);
  await expect(wf.locator("table.data-table").nth(1).locator("tbody tr")).toHaveCount(4);
  await expect(wf.locator(".alloc-insights li").first()).toBeVisible();
  await expect(wf.locator("canvas").first()).toBeVisible();
  await wf.getByRole("radio", { name: "近 5 年" }).click();
  await expect(wf).toContainText("樣本外期間");
  await expectNoHorizontalScroll(page);
  await errs.expectNoErrors();
});

test("資產配置和我的投資組合聯動：我的組合一起比較、資產清單改成我的持股、維持現在當目標", async ({ page }) => {
  const errs = trackErrors(page);
  await page.goto("/#/allocation");
  // 範例持股 → 不能用「我的持股」
  await fillKyc(page);
  await expect(page.getByRole("radio", { name: /我的持股/ })).toBeDisabled();
  await page.evaluate(() => {
    const h = (symbol: string, shares: number, type = "core") => ({ id: symbol + type, symbol, shares, cost: 1, type, tpPct: null, slPct: null });
    localStorage.setItem("stockdash:portfolio:holdings", JSON.stringify([h("VOO", 10), h("QQQ", 5), h("0050.TW", 100), h("NVDA", 3, "short")]));
    localStorage.setItem("stockdash:portfolio:isSample", "false");
  });
  await page.reload();
  // 有自己的持股 → 預設就用我的持股；切回原本 10 檔：我的組合一起比，0050 不在清單 → 提醒
  await expect(page.getByRole("radio", { name: "我的持股（3 檔）" })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("radio", { name: "原本的 10 檔" }).click();
  const cmp = page.locator(".my-compare");
  await expect(cmp).toContainText("我的組合（現在）");
  await expect(cmp).toContainText("0050.TW");
  await expect(page.locator(".wbars-legend")).toContainText("我的組合");
  // 切換成我的持股：只算核心持股（短線的 NVDA 不算）
  await page.getByRole("radio", { name: "我的持股（3 檔）" }).click();
  await expect(page.locator(".wbars-table tbody tr")).toHaveCount(3);
  await expect(cmp.locator(".warn-text")).toHaveCount(0);
  // 維持現在的配置 → 目標配置 source = current
  await cmp.getByRole("button", { name: "維持現在的配置" }).click();
  await expect(cmp).toContainText("目標配置是維持現在");
  const target = await page.evaluate(() => JSON.parse(localStorage.getItem("stockdash:allocation:target") ?? "null"));
  expect(target.source).toBe("current");
  expect(Object.keys(target.weights).sort()).toEqual(["0050.TW", "QQQ", "VOO"]);
  await errs.expectNoErrors();
});

test("資產配置：問卷過期 → 暫停個人化建議；重新確認後恢復；壓力測試與建議單", async ({ page }) => {
  const errs = trackErrors(page);
  await page.goto("/#/allocation");
  // 一年多以前填的問卷（範例資料）
  await page.evaluate(() =>
    localStorage.setItem(
      "stockdash:allocation:kyc",
      JSON.stringify({ answers: { inc: "穩定正向", ast: "50-300萬", liq: "低 (閒置資金)", hor: "10年以上", lia: "無負債" }, texts: ["", "", ""], updatedAt: "2024-01-01" }),
    ),
  );
  await page.reload();
  const gate = page.locator(".advice-gate");
  await expect(gate).toContainText("暫停個人化建議");
  await expect(gate).toContainText("2024-01-01");
  await expect(page.getByRole("button", { name: "儲存為我的目標配置" })).toBeDisabled();

  // 重新確認 → 通過，可以儲存
  await gate.getByRole("button", { name: /我的資料仍然正確/ }).click();
  await expect(gate).toContainText("建議前檢查通過");
  await expect(page.getByRole("button", { name: "儲存為我的目標配置" })).toBeEnabled();

  // 建議單：不是交易指令、有版本與檢查結果
  const [download] = await Promise.all([page.waitForEvent("download"), gate.getByRole("button", { name: /下載建議單/ }).click()]);
  expect(download.suggestedFilename()).toMatch(/^stockdash-advice-\d{8}-\d{4}\.json$/);
  const rec = JSON.parse(readFileSync((await download.path())!, "utf8"));
  expect(rec).toMatchObject({ type: "stockdash-advice", isOrder: false, approval: { required: true } });
  expect(rec.versions.model).toMatch(/robo-/);

  // 壓力測試：8 個情境
  await page.getByText(/壓力測試：遇到崩盤/).click();
  await expect(page.locator(".stress-table tbody tr")).toHaveCount(8);
  // 圖：每個情境一組橫條（表格收在「看詳細數字」）
  await expect(page.locator(".stress-group")).toHaveCount(8);
  await expect(page.locator(".stress-group .mini-bar").first()).toBeVisible();
  await expectNoHorizontalScroll(page);
  await errs.expectNoErrors();
});
