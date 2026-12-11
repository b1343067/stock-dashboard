// 資料健康（#/health）與定期定額回測（#/dca）
// 資料健康用固定的 runs.json／status.json（不依賴每天的更新結果；data 分支剛開始也還沒有 runs.json）
// 定期定額用真實的長期價格（只檢查結構與邏輯，不檢查每天會變的數字）
import { expect, test, type Page } from "@playwright/test";
import { expectNoHorizontalScroll, trackErrors } from "./helpers";

const steps = { fetch: "success", ml: "success", signalStats: "success", news: "success", notify: "success" };
function isoDaysAgo(n: number, hour = 22) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - n);
  d.setUTCHours(hour, 20, 0, 0);
  return d.toISOString().replace(/\.\d{3}Z$/, "Z");
}
const RUNS = {
  runs: [
    { at: isoDaysAgo(1), source: "cron", result: "partial", total: 3, ok: 2, failed: ["BRK-B"], incomplete: [], repaired: ["VOO"], steps: { ...steps, notify: "failure" }, latest: { USD: "2026-12-10" }, durationSec: 300, runUrl: "https://github.com/o/r/actions/runs/2" },
    { at: isoDaysAgo(2), source: "schedule", result: "ok", total: 3, ok: 3, failed: [], incomplete: [], repaired: [], steps, latest: { USD: "2026-12-09" }, durationSec: 240, runUrl: "https://github.com/o/r/actions/runs/1" },
    // 第 3 天沒有執行（排程漏掉）
    { at: isoDaysAgo(4), source: "cron", result: "failed", total: 0, ok: 0, failed: [], incomplete: [], repaired: [], steps: { fetch: "failure", ml: "skipped", signalStats: "skipped", news: "skipped", notify: "skipped" }, latest: {} },
  ],
};
const STATUS = {
  generatedAt: isoDaysAgo(1),
  summary: { total: 3, ok: 2, failed: ["BRK-B"], incomplete: [] },
  tickers: {
    VOO: { result: "ok", repaired: ["修正 1 筆高低價"] },
    QQQ: { result: "ok", repaired: [] },
    "BRK-B": { result: "download", reason: "下載失敗（已重試 3 次）" },
  },
};

async function mockHealth(page: Page, runs: unknown = RUNS) {
  await page.route("**/data/runs.json", (r) => r.fulfill({ json: runs }));
  await page.route("**/data/status.json", (r) => r.fulfill({ json: STATUS }));
}

test("資料健康：最新結論、30 天時間軸、失敗的股票、每次紀錄與 GitHub 連結", async ({ page }) => {
  const t = trackErrors(page);
  await mockHealth(page);
  await page.goto("/");
  // 頁尾每一頁都有入口
  await page.goto("/#/market");
  await page.locator(".footer").getByRole("link", { name: "🩺 資料健康" }).click();
  await expect(page).toHaveURL(/#\/health$/);

  await expect(page.locator(".health-verdict")).toContainText("最新一次更新部分失敗");
  await expect(page.locator(".health-verdict")).toContainText("2/3");
  await expect(page.locator(".health-timeline li")).toHaveCount(30);
  // 沒有執行的那天、失敗的那天都要看得到
  await expect(page.locator(".health-timeline li.none").first()).toBeVisible();
  await expect(page.locator(".health-timeline li.failed")).toHaveCount(1);
  await expect(page.getByText("常失敗的股票：BRK-B（1 次）")).toBeVisible();
  await expect(page.getByText("失敗過的步驟：抓資料（1 次）、Discord 通知（1 次）")).toBeVisible();

  // 失敗的一直顯示；自動修正收起來
  const issues = page.locator(".health-issues").first();
  await expect(issues).toContainText("BRK-B");
  await expect(issues).toContainText("下載失敗（已重試 3 次）");
  await expect(page.getByText("自動修正的小問題：1 檔")).toBeVisible();
  await expect(page.getByText("修正 1 筆高低價")).toBeHidden();
  await page.getByText("自動修正的小問題：1 檔").click();
  await expect(page.getByText("修正 1 筆高低價")).toBeVisible();

  // 每次紀錄收在 details 裡，點開才看到；有連到 GitHub Actions 的記錄
  await page.locator(".health-runs > summary").click();
  await expect(page.locator(".health-runs tbody tr")).toHaveCount(3);
  await expect(page.locator(".health-runs tbody tr").first().getByRole("link", { name: "記錄" })).toHaveAttribute("href", "https://github.com/o/r/actions/runs/2");
  await expect(page.locator(".health-runs tbody tr").nth(2)).toContainText("失敗");
  await t.expectNoErrors();
});

test("資料健康：還沒有 runs.json 也不會壞，顯示提示", async ({ page }) => {
  const t = trackErrors(page);
  await page.route("**/data/runs.json", (r) => r.fulfill({ status: 404, body: "" }));
  await page.route("**/data/status.json", (r) => r.fulfill({ json: STATUS }));
  await page.goto("/#/health");
  await expect(page.locator(".health-verdict")).toContainText("還沒有更新紀錄");
  // 最新資料日期改用 index.json
  await expect(page.locator(".health-lags .stat").first()).toBeVisible();
  t.errors.splice(0, t.errors.length, ...t.errors.filter((e) => !e.includes("404"))); // 404 是故意的
  await t.expectNoErrors();
});

test("定期定額回測：預設 0050 vs VOO、結果表、只看一檔、改金額會重算、網址記住標的", async ({ page }) => {
  const t = trackErrors(page);
  await page.goto("/#/market");
  await page.getByRole("link", { name: /定期定額回測/ }).first().click();
  await expect(page).toHaveURL(/#\/dca$/);

  const verdict = page.locator(".dca-verdict");
  await expect(verdict).toContainText("0050.TW");
  await expect(verdict).toContainText("VOO");
  await expect(verdict).toContainText("每月 NT$5,000");
  await expect(page.locator(".dca-chart svg path")).not.toHaveCount(0);
  // 表格：兩檔各一欄
  await expect(page.locator(".dca-table thead th")).toHaveCount(3);
  await expect(page.locator(".dca-table")).toContainText("年化報酬（XIRR）");

  // 總投入 = 每月金額 × 扣款次數（從結論那句話讀次數）
  const text = (await verdict.textContent()) ?? "";
  const times = Number(/共扣款 (\d+) 次/.exec(text)?.[1]);
  expect(times).toBeGreaterThan(12);
  await expect(page.locator(".dca-table tbody tr").first()).toContainText((times * 5000).toLocaleString("en-US"));

  // 只看一檔
  await page.getByLabel("比較（選填）").selectOption("");
  await expect(page).toHaveURL(/#\/dca\/0050\.TW$/);
  await expect(page.locator(".dca-table thead th")).toHaveCount(2);

  // 改每月金額 → 重算；設定存在瀏覽器，重新整理後還在
  await page.getByLabel("每月投入（新台幣）").fill("10000");
  await expect(verdict).toContainText("每月 NT$10,000");
  await page.reload();
  await expect(page.locator(".dca-verdict")).toContainText("每月 NT$10,000");
  await expect(page.locator(".dca-table thead th")).toHaveCount(2);

  // 換標的
  await page.getByLabel("標的").selectOption("QQQ");
  await expect(page).toHaveURL(/#\/dca\/QQQ$/);
  await expect(page.locator(".dca-verdict")).toContainText("QQQ");
  await t.expectNoErrors();
});

test("定期定額回測：讀不到長期價格時顯示提示，不會壞", async ({ page }) => {
  const t = trackErrors(page);
  await page.route("**/data/long/VOO.json", (r) => r.fulfill({ status: 404, body: "" }));
  await page.goto("/#/dca/0050.TW,VOO");
  await expect(page.getByText("讀不到 VOO 的長期價格資料，無法回測。")).toBeVisible();
  t.errors.splice(0, t.errors.length, ...t.errors.filter((e) => !e.includes("404")));
  await t.expectNoErrors();
});

test("資料健康、定期定額手機版：沒有橫向捲軸 @mobile", async ({ page }) => {
  const t = trackErrors(page);
  await mockHealth(page);
  await page.goto("/#/health");
  await expect(page.locator(".health-verdict")).toBeVisible();
  await page.locator(".health-runs > summary").click();
  await expectNoHorizontalScroll(page);
  await page.goto("/#/dca");
  await expect(page.locator(".dca-verdict")).toBeVisible();
  await expectNoHorizontalScroll(page);
  await page.setViewportSize({ width: 375, height: 800 });
  await page.waitForTimeout(300);
  await expectNoHorizontalScroll(page);
  await t.expectNoErrors();
});
