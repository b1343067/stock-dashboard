// 再平衡（#/allocation/rebalance）：核心持股 vs 目標配置、只用新資金／完整再平衡、紀錄、寫回投資組合、回測、提醒
// 持股一律用明顯的範例數字（儲存庫是公開的）。
import { expect, test } from "@playwright/test";
import { expectNoHorizontalScroll, trackErrors, type Page } from "./helpers";

const TARGET = { weights: { VOO: 0.5, TLT: 0.2, GLD: 0.15, "0050.TW": 0.15 }, source: "manual", profile: "穩健型", savedAt: "2026-12-01" };
/** 範例：VOO 偏多、TLT／GLD 沒有、另外一檔短線（不納入） */
const HOLDINGS = [
  { id: "h1", symbol: "VOO", shares: 10, cost: 400, type: "core", tpPct: null, slPct: null },
  { id: "h2", symbol: "0050.TW", shares: 1000, cost: 80, type: "core", tpPct: null, slPct: null },
  { id: "h3", symbol: "NVDA", shares: 5, cost: 100, type: "short", tpPct: null, slPct: null },
];

async function seed(page: Page, o: { target?: unknown; holdings?: unknown; settings?: unknown } = {}) {
  await page.addInitScript((d) => {
    if (d.target !== undefined) localStorage.setItem("stockdash:allocation:target", JSON.stringify(d.target));
    if (d.holdings !== undefined) {
      localStorage.setItem("stockdash:portfolio:holdings", JSON.stringify(d.holdings));
      localStorage.setItem("stockdash:portfolio:isSample", "false");
    }
    if (d.settings !== undefined) localStorage.setItem("stockdash:allocation:rebalance", JSON.stringify(d.settings));
  }, o);
}

test("再平衡：偏離、緊急提醒、只用新資金不賣、完整再平衡會賣；記錄後寫回持股", async ({ page }) => {
  const errs = trackErrors(page);
  await seed(page, { target: TARGET, holdings: HOLDINGS, settings: { contribution: 60000, contributionCurrency: "TWD" } });
  await page.goto("/#/allocation/rebalance");
  await expect(page.getByRole("link", { name: "再平衡" })).toHaveAttribute("aria-current", "page");
  // 偏離表：4 檔目標資產＋現金一列；TLT、GLD 完全沒有 → 緊急；合計 100%
  await expect(page.locator(".reb-alert")).toContainText("緊急門檻");
  const driftCard = page.locator("#reb-drift").locator("xpath=..");
  await expect(driftCard.locator("tbody tr")).toHaveCount(5);
  await expect(driftCard.locator("tfoot")).toContainText("100.0%");
  await expect(driftCard.locator("tbody tr").first()).toContainText("45.0% ～ 55.0%");
  // 政策摘要
  await expect(page.locator(".reb-policy")).toContainText("混合式");
  // 短線不納入
  await expect(page.locator(".reb-status").locator("xpath=..")).toContainText("短線部位");

  // 只用新資金：只有買進
  const plan = page.locator("#reb-plan").locator("xpath=..");
  await expect(plan.locator("tbody tr").first()).toBeVisible();
  await expect(plan.locator(".reb-sell")).toHaveCount(0);
  await expect(plan).toContainText("只用新資金拉不回容忍區間");
  // 完整再平衡：會賣出超配的
  await page.getByRole("radio", { name: /完整再平衡/ }).click();
  await expect(plan.locator(".reb-sell").first()).toBeVisible();
  await expect(page.locator(".reb-advice")).toContainText("建議執行");

  // 記錄＋寫回持股：VOO 股數變少、紀錄多一筆
  const sold = await plan.locator("tbody tr", { has: page.locator(".reb-sell") }).filter({ hasText: "VOO" }).locator("td").nth(2).innerText();
  await page.getByLabel("同時更新投資組合的持股股數").check();
  await page.getByRole("button", { name: "我已照這個建議下單" }).click();
  await expect(page.locator("#reb-history").locator("xpath=..").locator("tbody tr")).toHaveCount(1);
  const voo = await page.evaluate(() => JSON.parse(localStorage.getItem("stockdash:portfolio:holdings")!).find((h: { symbol: string; type: string }) => h.symbol === "VOO" && h.type === "core").shares);
  expect(voo).toBe(10 - Number(sold));
  // 上次再平衡日期 = 今天，下次建議檢查 = 一個月後
  await expect(page.locator(".reb-status")).not.toContainText("還沒有");
  await errs.expectNoErrors();
});

test("再平衡：範例持股不能寫回；沒有目標配置時提示去設定", async ({ page }) => {
  await page.goto("/#/allocation/rebalance");
  await expect(page.getByRole("link", { name: "去設定目標配置" })).toBeVisible();
  await seed(page, { target: TARGET, settings: { contribution: 30000, mode: "full" } });
  await page.reload();
  await expect(page.getByText("目前是範例持股。")).toBeVisible();
  await expect(page.getByLabel("範例持股不會被修改")).toBeDisabled();
});

test("再平衡：回測 9 種政策（日曆／混合／門檻 × 目的地）、標出最划算", async ({ page }) => {
  const errs = trackErrors(page);
  await seed(page, { target: TARGET, holdings: HOLDINGS, settings: { contribution: 30000 } });
  await page.goto("/#/allocation/rebalance");
  await page.getByText("📈 回測：哪一種再平衡政策最划算？").click();
  const bt = page.locator(".reb-bt");
  await expect(bt.locator("tbody tr")).toHaveCount(9);
  await expect(bt.locator(".reb-best-tag")).toHaveCount(1);
  await errs.expectNoErrors();
});

test("投資組合頁：核心持股超過緊急門檻才顯示再平衡提醒", async ({ page }) => {
  await seed(page, { target: TARGET, holdings: HOLDINGS });
  await page.goto("/#/portfolio");
  await expect(page.locator(".reb-alert")).toContainText("緊急門檻");
  await page.locator(".reb-alert").getByRole("link").click();
  await expect(page).toHaveURL(/#\/allocation\/rebalance/);
});

test("投資組合頁：沒有偏離就不提醒", async ({ page }) => {
  await seed(page, { target: { weights: { VOO: 1 }, source: "manual" }, holdings: [HOLDINGS[0]] });
  await page.goto("/#/portfolio");
  await expect(page.locator(".portfolio")).toBeVisible();
  await expect(page.locator(".reb-alert")).toHaveCount(0);
});

test("再平衡：localStorage 壞掉也不會出錯", async ({ page }) => {
  const errs = trackErrors(page);
  await page.addInitScript(() => {
    localStorage.setItem("stockdash:allocation:target", JSON.stringify({ weights: { VOO: 0.6, TLT: 0.4 } }));
    localStorage.setItem("stockdash:allocation:rebalance", "{壞掉");
    localStorage.setItem("stockdash:allocation:history", JSON.stringify([{ date: 3 }, "x"]));
  });
  await page.goto("/#/allocation/rebalance");
  await expect(page.locator(".reb-status")).toBeVisible();
  await expect(page.getByText("還沒有紀錄")).toBeVisible();
  await errs.expectNoErrors();
});

test("再平衡：手機版沒有橫向捲軸 @mobile", async ({ page }) => {
  await seed(page, { target: TARGET, holdings: HOLDINGS, settings: { contribution: 30000, mode: "full" } });
  await page.goto("/#/allocation/rebalance");
  await expect(page.locator(".reb-plan")).toBeVisible();
  await expectNoHorizontalScroll(page);
});

test("再平衡政策：目的地「回到邊界」賣得比「回到目標」少；週轉率與成本 bps；填實際成交價", async ({ page }) => {
  const errs = trackErrors(page);
  await seed(page, { target: TARGET, holdings: HOLDINGS, settings: { contribution: 0, mode: "full" } });
  await page.goto("/#/allocation/rebalance");
  const plan = page.locator("#reb-plan").locator("xpath=..");
  const sold = async () => {
    let sum = 0;
    for (const row of await plan.locator("tbody tr", { has: page.locator(".reb-sell") }).all()) sum += Number((await row.locator("td").nth(4).innerText()).replace(/[^0-9.]/g, ""));
    return sum;
  };
  await expect(plan.locator(".reb-sell").first()).toBeVisible();
  const toTarget = await sold();
  await expect(plan.locator(".reb-turnover")).toContainText("bps");
  await page.getByText("設定：規則、容忍區間、成本控制、手續費").click();
  await page.getByLabel("觸發後交易到哪裡").selectOption("edge");
  await expect(page.locator(".reb-policy")).toContainText("容忍帶邊緣");
  await expect.poll(sold).toBeLessThan(toTarget);
  // 記錄後填實際成交價 → 顯示實際滑價
  await page.getByRole("button", { name: "我已照這個建議下單" }).click();
  await page.getByText("填實際成交價（檢驗成本模型）").click();
  const first = page.locator(".reb-fill input").first();
  const suggested = Number(((await page.locator(".reb-fill .field span").first().innerText()).match(/([\d.]+)）/) ?? [])[1]);
  await first.fill(String((suggested * 1.001).toFixed(2)));
  await expect(page.locator(".reb-slip")).toContainText("已填 1 筆");
  await errs.expectNoErrors();
});
