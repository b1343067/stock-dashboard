// 核心／衛星／現金（資產配置頁最上面）＋核心只放 ETF
// 持股用明顯的測試資料（不是任何人的真實持股）
import { expect, test } from "@playwright/test";
import { expectNoHorizontalScroll, trackErrors, type Page } from "./helpers";

async function seed(page: Page, extra: Record<string, unknown> = {}) {
  await page.addInitScript((more) => {
    const h = [
      { id: "a", symbol: "VOO", shares: 10, cost: 500, type: "core", tpPct: null, slPct: null },
      { id: "b", symbol: "TLT", shares: 20, cost: 90, type: "core", tpPct: null, slPct: null },
      { id: "c", symbol: "NVDA", shares: 30, cost: 120, type: "short", tpPct: null, slPct: null },
    ];
    // addInitScript 每次載入都會跑：只在第一次寫入，才測得到「重新整理後還在」
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.setItem("stockdash:portfolio:holdings", JSON.stringify(h));
    localStorage.setItem("stockdash:portfolio:isSample", "false");
    localStorage.setItem("stockdash:allocation:rebalance", JSON.stringify({ cashUsd: 800 }));
    for (const [k, v] of Object.entries(more)) localStorage.setItem(`stockdash:${k}`, JSON.stringify(v));
  }, extra);
}

test("三層比例：現在 vs 目標、衛星超過上限提醒、存目標會同步到投資組合與再平衡", async ({ page }) => {
  const errs = trackErrors(page);
  await seed(page);
  await page.goto("/#/allocation");
  const card = page.locator(".bucket-card");
  await expect(card.getByRole("heading", { name: "核心／衛星／現金" })).toBeVisible();
  await expect(card.locator(".bucket-rows li")).toHaveCount(3);
  // 30 股 NVDA 是短線（衛星），一定遠超過 20% 上限
  await expect(card.locator(".bucket-rows li", { hasText: "衛星" })).toContainText("超過上限");

  await expect(card.getByLabel("現金（台幣）")).toBeVisible(); // 現金不用點開就能輸入
  await card.getByText("調整目標比例").click();
  await card.getByLabel("核心 %").fill("60");
  await card.getByLabel("衛星上限 %").fill("25");
  await expect(card.getByRole("button", { name: "儲存目標比例" })).toBeDisabled(); // 60+25+10 ≠ 100
  await card.getByLabel("現金 %").fill("15");
  await card.getByRole("button", { name: "儲存目標比例" }).click();
  await expect(card.getByRole("status")).toContainText("短線上限 29.4%");
  const stored = await page.evaluate(() => ({
    p: JSON.parse(localStorage.getItem("stockdash:portfolio:settings") ?? "{}").shortCapPct,
    r: JSON.parse(localStorage.getItem("stockdash:allocation:rebalance") ?? "{}"),
    b: JSON.parse(localStorage.getItem("stockdash:allocation:buckets") ?? "{}"),
    c: JSON.parse(localStorage.getItem("stockdash:allocation:bucketCash") ?? "0"),
  }));
  expect(stored.p).toBe(29.4);
  expect(stored.b).toEqual({ core: 60, sat: 25, cash: 15 });
  // 第一版存在再平衡的現金搬到避險現金（台幣），再平衡的不會再被拿去買股票
  expect(stored.c).toBeGreaterThan(800 * 20);
  expect(stored.r.cashUsd).toBe(0);

  // 重新整理後目標還在
  await page.reload();
  await expect(page.locator(".bucket-rows li", { hasText: "衛星" })).toContainText("上限 25%");
  await errs.expectNoErrors();
});

test("再平衡只管核心：衛星持有的 NVDA 不會被叫你買", async ({ page }) => {
  const errs = trackErrors(page);
  await seed(page, { "allocation:target": { weights: { VOO: 0.5, TLT: 0.3, NVDA: 0.2 }, source: "bl", profile: "穩健型", savedAt: "2026-12-01" } });
  await page.goto("/#/allocation/rebalance");
  await expect(page.getByRole("status").filter({ hasText: "NVDA 是你自己操盤的衛星" })).toBeVisible();
  // 偏離表只列核心目標的資產
  await expect(page.locator("td", { hasText: /^NVDA$/ })).toHaveCount(0);
  await expect(page.locator("td", { hasText: /^VOO$/ })).not.toHaveCount(0);
  // 一鍵從目標拿掉 → 提示消失、存的目標不再有 NVDA
  await page.getByRole("button", { name: "從目標拿掉 NVDA" }).click();
  await expect(page.getByText("NVDA 是你自己操盤的衛星")).toHaveCount(0);
  const w = await page.evaluate(() => JSON.parse(localStorage.getItem("stockdash:allocation:target") ?? "{}").weights);
  expect(Object.keys(w).sort()).toEqual(["TLT", "VOO"]);
  await errs.expectNoErrors();
});

test("核心只放 ETF：個股被排除", async ({ page }) => {
  const errs = trackErrors(page);
  await seed(page, { "allocation:mode": "all", "allocation:settings": { universe: "default" } });
  await page.goto("/#/allocation");
  await expect(page.locator(".alloc-chip", { hasText: "NVDA" })).toBeVisible();
  await page.getByLabel("核心只放 ETF（個股留給衛星自己操盤）").check();
  await expect(page.locator(".alloc-chip.is-off", { hasText: "NVDA" })).toBeVisible();
  await expect(page.locator(".alloc-chip.is-off", { hasText: "VOO" })).toHaveCount(0);
  await expect(page.getByText(/已排除個股：.*NVDA/)).toBeVisible();
  await errs.expectNoErrors();
});

test("手機：三層比例不會橫向捲動 @mobile", async ({ page }) => {
  const errs = trackErrors(page);
  await seed(page);
  await page.goto("/#/allocation");
  await expect(page.locator(".bucket-rows li")).toHaveCount(3);
  await expectNoHorizontalScroll(page);
  await errs.expectNoErrors();
});
test("再平衡：不想新買的股票一鍵從目標拿掉", async ({ page }) => {
  const errs = trackErrors(page);
  await seed(page, {
    "allocation:target": { weights: { VOO: 0.5, TLT: 0.2, GLD: 0.3 }, source: "bl", profile: "穩健型", savedAt: "2026-12-01" },
    "allocation:rebalance": { cashUsd: 0, contribution: 5000, contributionCurrency: "USD" },
    "allocation:bucketCash": 0,
  });
  await page.goto("/#/allocation/rebalance");
  // GLD 核心裡 0 股 → 會被建議買進，旁邊有「拿掉 GLD」
  await page.getByRole("button", { name: "拿掉 GLD" }).click();
  const w = await page.evaluate(() => JSON.parse(localStorage.getItem("stockdash:allocation:target") ?? "{}").weights);
  expect(Object.keys(w).sort()).toEqual(["TLT", "VOO"]);
  await expect(page.getByRole("button", { name: "拿掉 GLD" })).toHaveCount(0);
  await errs.expectNoErrors();
});
