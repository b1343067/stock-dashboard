// 投資組合（第三階段）
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { trackErrors } from "./helpers";

// 注意：上傳用的檔案要放在「純英文路徑」。Playwright 預設的測試輸出資料夾名稱
// 會包含中文測試標題與「：」「→」等符號，用那裡的檔案上傳會靜靜地失敗（網站收不到檔案）。
const workDir = mkdtempSync(join(tmpdir(), "stockdash-e2e-"));

test("投資組合：範例持股 → 清除 → 新增 → 匯出 → 匯入", async ({ page }) => {
  const t = trackErrors(page);
  page.on("dialog", (d) => d.accept());
  await page.goto("/#/portfolio");

  // 第一次打開顯示範例持股（修正 #6）
  await expect(page.locator(".sample-banner")).toContainText("範例持股");
  expect(await page.locator(".holdings-table tbody tr").count()).toBeGreaterThan(0);

  // 清除範例並新增兩筆（其中一筆台股，驗證換匯提示）
  await page.getByRole("button", { name: "清除範例，開始輸入" }).click();
  const add = async (symbol: string, shares: string, cost: string, short = false) => {
    if ((await page.locator(".holding-form").count()) === 0) await page.getByRole("button", { name: "＋ 新增持股" }).click();
    const form = page.locator(".holding-form");
    await form.getByLabel("股票代號").fill(symbol);
    await form.getByLabel("股數").fill(shares);
    await form.getByLabel(/平均成本/).fill(cost);
    if (short) await form.getByRole("radio", { name: "短線" }).click();
    await form.getByRole("button", { name: "新增" }).click();
  };
  await add("VOO", "2", "500");
  await add("0050.TW", "1000", "80", true);
  await expect(page.locator(".holdings-table tbody tr")).toHaveCount(2);
  await expect(page.locator(".sample-banner")).toHaveCount(0);
  await expect(page.locator(".portfolio .hint").first()).toContainText("換算成美元");
  // 短線部位有停利停損價
  await expect(page.locator(".holdings-table tbody tr", { hasText: "0050.TW" })).toContainText("停利");

  // 匯出
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "匯出" }).click()]);
  expect(download.suggestedFilename()).toMatch(/^my-portfolio-\d{8}\.json$/);
  const file = join(workDir, "export.json");
  await download.saveAs(file);
  expect(JSON.parse(readFileSync(file, "utf8")).holdings).toHaveLength(2);

  // 清掉瀏覽器資料 → 回到範例 → 匯入剛剛的檔案
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.locator(".sample-banner")).toBeVisible();
  await page.locator(".portfolio > .card input[type=file]").first().setInputFiles(file);
  await expect(page.locator(".flash")).toContainText("已匯入 2 筆持股");
  await expect(page.locator(".holdings-table tbody tr")).toHaveCount(2);

  // 格式錯誤的檔案 → 顯示錯誤，不會壞掉
  const bad = join(workDir, "bad.json");
  writeFileSync(bad, '{"foo":1}');
  await page.locator(".portfolio > .card input[type=file]").first().setInputFiles(bad);
  await expect(page.locator(".flash")).toContainText("匯入失敗");
  await expect(page.locator(".holdings-table tbody tr")).toHaveCount(2);
  await t.expectNoErrors();
});

test("完整備份：下載 → 清除 → 還原，資料全部回來", async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto("/#/portfolio");
  await page.evaluate(() => {
    localStorage.setItem("stockdash:portfolio:holdings", JSON.stringify([{ id: "x", symbol: "VOO", shares: 3, cost: 400, type: "core", tpPct: null, slPct: null }]));
    localStorage.setItem("stockdash:portfolio:isSample", "false");
    localStorage.setItem("stockdash:theme", '"dark"');
  });
  await page.reload();
  const card = page.locator(".backup-card");
  await expect(card).toBeVisible();
  await card.locator("summary").first().click(); // 平常收起來
  const [download] = await Promise.all([page.waitForEvent("download"), card.getByRole("button", { name: "下載完整備份" }).click()]);
  expect(download.suggestedFilename()).toMatch(/^stockdash-backup-\d{4}-\d{2}-\d{2}\.json$/);
  const file = join(workDir, "backup.json");
  await download.saveAs(file);
  const json = JSON.parse(readFileSync(file, "utf8"));
  expect(json.app).toBe("stockdash");
  expect(json.data["portfolio:holdings"][0].symbol).toBe("VOO");

  // 清掉資料 → 還原
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  page.once("dialog", (d) => void d.accept());
  await card.locator("input[type=file]").setInputFiles(file);
  await page.waitForLoadState("load");
  await expect(page.locator(".holdings-table tbody tr")).toHaveCount(1);
  expect(await page.evaluate(() => localStorage.getItem("stockdash:theme"))).toBe('"dark"');

  // 不是備份檔 → 錯誤訊息，不會覆蓋
  const bad = join(workDir, "not-backup.json");
  writeFileSync(bad, JSON.stringify({ holdings: [] }));
  await card.locator("input[type=file]").setInputFiles(bad);
  await expect(card.locator(".error")).toContainText("不是本網站的完整備份檔");
  await errors.expectNoErrors();
});

test("股票分割：持股模式提醒、套用後股數 ×10、成本 ÷10，不再提醒", async ({ page }) => {
  const errors = trackErrors(page);
  // 模擬 index.json：VOO 最近分割（實際沒有，只是測試）
  // 先讀一次真的 index.json 再改（在 route 裡用 route.fetch()，遇到重新整理時回應會被丟掉而出錯）
  const real = await (await page.request.get("/data/index.json")).json();
  const voo = real.tickers.find((x: { symbol: string }) => x.symbol === "VOO");
  voo.splits = [{ date: voo.lastDate, ratio: 10 }];
  await page.route("**/data/index.json", (route) => route.fulfill({ json: real }));
  await page.goto("/#/portfolio");
  await page.evaluate(() => {
    localStorage.setItem("stockdash:portfolio:holdings", JSON.stringify([{ id: "x", symbol: "VOO", shares: 3, cost: 400, type: "core", tpPct: null, slPct: null }]));
    localStorage.setItem("stockdash:portfolio:isSample", "false");
  });
  await page.reload();
  const notice = page.locator(".ca-notice");
  await expect(notice).toContainText("VOO");
  await notice.getByRole("button", { name: /套用/ }).click();
  await expect(notice).toHaveCount(0);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("stockdash:portfolio:holdings") ?? "[]"));
  expect(saved[0]).toMatchObject({ shares: 30, cost: 40 });
  await page.reload();
  await expect(page.locator(".ca-notice")).toHaveCount(0);
  await errors.expectNoErrors();
});

test("賣出：持股模式扣股數＋記已實現損益、賣完移除；交易紀錄模式新增賣出交易", async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto("/#/portfolio");
  // 範例資料（不是真實持股）
  await page.evaluate(() => {
    const h = (id: string, symbol: string, shares: number, cost: number) => ({ id, symbol, shares, cost, type: "short", tpPct: null, slPct: null });
    localStorage.setItem("stockdash:portfolio:holdings", JSON.stringify([h("a", "VOO", 10, 100), h("b", "QQQ", 2, 100)]));
    localStorage.setItem("stockdash:portfolio:isSample", "false");
  });
  await page.reload();
  const rows = page.locator(".holdings-table tbody tr");
  await expect(rows).toHaveCount(2);

  // 賣 4 股 VOO（成交價 150、手續費 5）→ 剩 6 股，已實現 4 ×（150 − 100）− 5 = 195
  await rows.filter({ hasText: "VOO" }).getByRole("button", { name: "賣出" }).click();
  const form = page.locator(".sell-form");
  await form.getByLabel("賣出股數").fill("4");
  await form.getByLabel(/成交價/).fill("150");
  await form.getByLabel(/手續費/).fill("5");
  await expect(form.locator(".sell-preview")).toContainText("195");
  await form.getByRole("button", { name: "確認賣出" }).click();
  await expect(form).toHaveCount(0);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("stockdash:portfolio:holdings") ?? "[]"));
  expect(saved.find((x: { symbol: string }) => x.symbol === "VOO").shares).toBe(6);
  await expect(page.locator(".realized-card")).toContainText("195");

  // 券商用先進先出：填這次賣出的總成本 360 → 損益 = 2 × 150 − 0 − 360 = −60；剩下 4 股平均成本 (600 − 360) ÷ 4 = 60
  await rows.filter({ hasText: "VOO" }).getByRole("button", { name: "賣出" }).click();
  await form.getByLabel("賣出股數").fill("2");
  await form.getByLabel(/成交價/).fill("150");
  await form.getByLabel(/這次賣出的總成本/).fill("360");
  await expect(form.locator(".sell-preview")).toContainText("-US$60.00");
  await form.getByRole("button", { name: "確認賣出" }).click();
  const after = await page.evaluate(() => JSON.parse(localStorage.getItem("stockdash:portfolio:holdings") ?? "[]"));
  expect(after.find((x: { symbol: string }) => x.symbol === "VOO")).toMatchObject({ shares: 4, cost: 60 });

  // 超過持有 → 錯誤；全部賣出 → 從持股移除
  await rows.filter({ hasText: "QQQ" }).getByRole("button", { name: "賣出" }).click();
  await form.getByLabel("賣出股數").fill("3");
  await form.getByRole("button", { name: "確認賣出" }).click();
  await expect(form.locator(".error")).toContainText("不能超過持有的股數");
  await form.getByRole("button", { name: "全部賣出" }).click();
  await form.getByRole("button", { name: "確認賣出" }).click();
  await expect(rows).toHaveCount(1);
  await expect(page.locator(".realized-card tbody tr")).toHaveCount(3);
  await page.reload();
  await expect(page.locator(".realized-card tbody tr")).toHaveCount(3);

  // 交易紀錄模式：賣出 = 新增一筆 sell 交易
  await page.getByRole("radio", { name: "用交易紀錄計算" }).click();
  await page.getByRole("button", { name: "載入範例交易看看" }).click();
  const before = await page.evaluate(() => JSON.parse(localStorage.getItem("stockdash:portfolio:transactions") ?? "[]").length);
  await rows.first().getByRole("button", { name: "賣出" }).click();
  await form.getByRole("button", { name: "全部賣出" }).click();
  await form.getByRole("button", { name: "確認賣出" }).click();
  const tx = await page.evaluate(() => JSON.parse(localStorage.getItem("stockdash:portfolio:transactions") ?? "[]"));
  expect(tx).toHaveLength(before + 1);
  expect(tx.at(-1).type).toBe("sell");
  await errors.expectNoErrors();
});
